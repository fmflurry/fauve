import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, model } from '@angular/core';

export function readClock(value: string) {
  const match = /^(\d+)\s+(\*|\d+)\s+\*\s+\*\s+(\*|[0-6](?:,[0-6])*|1-5)$/.exec(value.trim());
  if (!match || Number(match[1]) > 59 || Number(match[2]) > 23) return null;
  const hour = match[2] === '*' ? null : Number(match[2]);
  const minute = Number(match[1]);
  const days =
    match[3] === '*'
      ? [0, 1, 2, 3, 4, 5, 6]
      : match[3] === '1-5'
        ? [1, 2, 3, 4, 5]
        : [...new Set(match[3]!.split(',').map(Number))];
  return {
    minute,
    hour,
    days,
    time: [hour ?? 0, minute].map((n) => String(n).padStart(2, '0')).join(':'),
  };
}
@Component({
  selector: 'fauve-clockwork',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@let face = clock();
    <svg viewBox="0 0 120 120" aria-hidden="true" stroke="#1b1416" stroke-width="2" fill="none">
      <circle cx="60" cy="60" r="57" fill="#b57743" />
      <circle cx="60" cy="60" r="53" stroke="#ffce88" fill="#232229" />
      <circle
        cx="60"
        cy="60"
        r="45"
        stroke="#ffd398"
        stroke-width="6"
        stroke-dasharray="2 21.562"
        transform="rotate(-1 60 60)"
      />
      <g class="cog">
        <circle
          cx="70"
          cy="75"
          r="15"
          stroke="#885736"
          stroke-width="6"
          stroke-dasharray="5 4.425"
        />
        <circle cx="70" cy="75" r="12" stroke="#be8250" stroke-width="3" />
        <path d="M58 75H82M70 63V87" stroke="#be8250" />
      </g>
      @if (face) {
        @if (face.hour !== null) {
          <path
            class="hand"
            d="M60 66V34"
            stroke-linecap="round"
            stroke-width="6"
            stroke="#ffa353"
            [style.transform]="'rotate(' + (face.hour * 30 + face.minute / 2) + 'deg)'"
          />
        }
        <path
          class="hand"
          d="M60 67V24"
          stroke-linecap="round"
          stroke="#ffe0ac"
          stroke-width="3"
          [style.transform]="'rotate(' + face.minute * 6 + 'deg)'"
        />
        <circle cx="60" cy="60" r="5" fill="#6ffbdc" />
      }
    </svg>
    <div class="controls">
      @if (face) {
        <div class="time">
          <input
            type="time"
            [attr.aria-label]="tr('Time in UTC')"
            #time
            [value]="face.hour === null ? '' : face.time"
            (change)="changeTime(time.value)"
          />
          UTC
        </div>
        @if (face.hour === null) {
          <small>{{ tr('Hourly at minute {0}', face.minute) }}</small>
        }
        <div class="days" role="group" [attr.aria-label]="tr('Days in UTC')">
          @for (day of days; track day; let i = $index) {
            <button
              type="button"
              [attr.aria-label]="day"
              [attr.aria-pressed]="face.days.includes(i)"
              [disabled]="face.days.length === 1 && face.days.includes(i)"
              (click)="toggle(i)"
            >
              {{ day[0] }}
            </button>
          }
        </div>
      } @else {
        <small>{{ tr('Custom schedule · UTC') }}</small
        ><button type="button" (click)="schedule.set('0 8 * * 1-5')">
          {{ tr('Use weekdays at 08:00') }}
        </button>
      }
    </div>`,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      gap: 0.7rem;
      align-items: center;
      justify-content: center;
      padding: 0.7rem;
      background: var(--bg);
      border: 1px solid var(--line);
      border-radius: 0.85rem;
    }
    svg {
      width: 5.7rem;
      flex: none;
    }
    .controls {
      display: grid;
      gap: 0.4rem;
      font-size: 0.81rem;
    }
    .time,
    .days {
      display: flex;
      align-items: center;
      gap: 0.3rem;
    }
    input {
      padding: 0.32rem;
      color: inherit;
      background: var(--bg-input);
      border: 1px solid var(--line);
      border-radius: 0.62rem 0.52rem 0.6rem 0.54rem;
      font: inherit;
      cursor: pointer;
    }
    .days button {
      width: 1.55rem;
      padding: 0.38rem 0;
      border-radius: 0.62rem 0.52rem 0.6rem 0.54rem;
    }
    button[aria-pressed='true'] {
      --stone-light: #ffb466;
      color: #23180e;
      background: var(--stone-ember);
      border-color: #f9ad58;
    }
    .hand {
      transform-origin: 60px 60px;
    }
    .cog {
      transform-origin: 70px 75px;
    }
    @media (prefers-reduced-motion: no-preference) {
      .hand {
        transition: transform 0.48s ease-out;
      }
      :host(:focus-within) .cog {
        animation: wind 8s linear infinite;
      }
    }
    @keyframes wind {
      to {
        transform: rotate(360deg);
      }
    }
  `,
})
export class Clockwork {
  protected readonly tr = translate;

  readonly schedule = model.required<string>();
  readonly clock = computed(() => readClock(this.schedule()));
  readonly days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  changeTime(time: string) {
    if (!time) return;
    const [h, m] = time.split(':').map(Number);
    const face = this.clock();
    if (face) this.write(m!, h!, face.days);
  }
  toggle(day: number) {
    const face = this.clock();
    if (!face) return;
    const next = new Set(face.days);
    if (next.has(day)) next.delete(day);
    else next.add(day);
    if (next.size) this.write(face.minute, face.hour, [...next].sort());
  }
  private write(m: number, h: number | null, days: number[]) {
    this.schedule.set([m, h ?? '*', '*', '*', days.length === 7 ? '*' : days.join(',')].join(' '));
  }
}
