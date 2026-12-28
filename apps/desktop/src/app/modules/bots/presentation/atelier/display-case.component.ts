import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { GolemTemplate } from '@fauve/shared';
import { BotAvatar } from '../bot-avatar/bot-avatar.component';
@Component({
  selector: 'fauve-display-case',
  imports: [BotAvatar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@let t = template();
    <div class="arch" [style.--aura]="t.appearance.eyes">
      <fauve-bot-avatar [botId]="t.id" [appearance]="t.appearance" />
      <svg
        viewBox="0 0 52 52"
        stroke="#291d1c"
        stroke-width="2.6"
        stroke-linejoin="round"
        stroke-linecap="round"
        fill="#dc9651"
        aria-hidden="true"
      >
        @switch (t.id) {
          @case ('researcher') {
            <path d="M28 29L44 45" stroke-width="11" />
            <path d="M28 29L44 45" stroke="#d89952" stroke-width="6" />
            <circle cx="19" cy="19" r="16" />
            <circle cx="19" cy="19" r="11" fill="#62dcd3" fill-opacity=".72" />
            <path d="M13 18Q14 13 19 13" stroke="white" />
          }
          @case ('writer') {
            <path d="M4 47L16 20L47 4L37 22L26 27H33L21 37L10 39Z" fill="#ffdfa1" />
            <path d="M6 45L33 17" />
          }
          @case ('inbox') {
            <rect x="4" y="12" width="44" height="31" rx="4" />
            <path d="M5 15L26 31L47 15" fill="#ffe2ad" />
          }
          @case ('assistant') {
            <rect x="9" y="6" width="34" height="42" rx="5" fill="#fff0d4" />
            <path d="M16 17H35M16 24H30M16 33L21 38L34 28" fill="none" />
            <rect x="17" y="3" width="18" height="7" rx="2" />
          }
          @default {
            <rect x="3" y="8" width="46" height="36" rx="5" fill="#313039" />
            <path d="M4 17H47" stroke="#e9b060" />
            <path d="M12 24L19 30L12 36M25 36H37" stroke="#80ffdd" fill="none" />
          }
        }
      </svg>
    </div>
    <strong>{{ t.name }}</strong>`,
  styles: `
    :host {
      display: grid;
      justify-items: center;
      position: relative;
      background: radial-gradient(ellipse at bottom, #43312b, transparent 70%), #17171b;
      border-radius: 0.9rem 0.9rem 0.4rem 0.4rem;
      overflow: hidden;
      padding: 0.7rem 0 0;
      isolation: isolate;
    }
    :host:before,
    :host:after {
      content: '';
      position: absolute;
      top: 10px;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: linear-gradient(
        135deg,
        #fbd396,
        #936139 44%,
        #3d291f 46% 55%,
        #ce8e4a 57%,
        #61452d
      );
    }
    :host:before {
      left: 10px;
    }
    :host:after {
      right: 10px;
    }
    .arch {
      display: grid;
      place-items: center;
      position: relative;
      width: 9rem;
      height: 7rem;
      border-radius: 6rem 6rem 0 0;
      background:
        radial-gradient(
          ellipse at center,
          color-mix(in srgb, var(--aura) 21%, transparent),
          transparent 75%
        ),
        #19191e;
      border: 1px solid #79583e;
      box-shadow:
        0 0 0 4px #27262b,
        0 0 0 5px #584433,
        inset 0 0 15px #101015;
    }
    .arch:after {
      content: '';
      position: absolute;
      inset: auto -12% 0;
      height: 9px;
      border-radius: 5px;
      background: linear-gradient(#ffc681, #8c5734 50%, #432f28 52%);
    }
    fauve-bot-avatar {
      width: 6.25rem;
      height: 6.25rem;
      transform-origin: 50% 95%;
    }
    svg {
      position: absolute;
      width: 2.55rem;
      bottom: 0.6rem;
      right: 0.45rem;
      transform: rotate(12deg);
      transform-origin: 70% 80%;
    }
    strong {
      position: relative;
      text-align: center;
      padding: 0.34rem 1.3rem;
      background: linear-gradient(165deg, #ffc784, #c78f51 60%, #efb975);
      box-shadow: inset 0 0 0 2px #64411e;
      border: 1px solid #e6aa63;
      border-radius: 0.3rem;
      color: #362211;
      font:
        700 0.88rem ui-monospace,
        monospace;
      margin: -0.35rem 0 0.58rem;
    }
    @media (prefers-reduced-motion: no-preference) {
      :host-context(article:hover) svg,
      :host-context(article:focus-within) svg {
        transform: translate(-0.6rem, -1.2rem) rotate(-17deg);
      }
      :host-context(article:hover) fauve-bot-avatar,
      :host-context(article:focus-within) fauve-bot-avatar {
        transform: rotate(-6deg) translateY(-4px);
        filter: drop-shadow(0 0 7px color-mix(in srgb, var(--aura) 38%, transparent));
      }
      svg,
      fauve-bot-avatar {
        transition:
          transform 0.42s cubic-bezier(0.2, 0.8, 0.28, 1.42),
          filter 0.3s;
      }
    }
  `,
})
export class DisplayCase {
  readonly template = input.required<GolemTemplate>();
}
