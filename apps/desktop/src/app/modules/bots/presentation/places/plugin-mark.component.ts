import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { agendaId } from '@fauve/shared';

@Component({
  selector: 'fauve-plugin-mark',
  host: { 'aria-hidden': 'true' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      @if (kind() === agendaId) {
        <rect x="3" y="5" width="18" height="16" rx="4" />
        <path d="M7.5 3v4m9-4v4M3 10h18m-14 4h1m3.5 0h1m3.5 0h1M7 17.5h1m3.5 0h1" />
      } @else {
        <path
          d="M8 4 4 10m12-6 4 6M2 10h20l-2.5 9a2 2 0 0 1-2 1.5h-11a2 2 0 0 1-2-1.5L2 10Zm6 4 .5 3m7.5-3-.5 3M12 14v3"
        />
      }
    </svg>
  `,
  styles: `
    :host {
      display: inline-grid;
      width: 1.15em;
      color: var(--tint, var(--accent));
      vertical-align: middle;
      flex: none;
    }
    svg {
      width: 100%;
      filter: drop-shadow(0 0 0.35rem color-mix(in srgb, currentColor 30%, transparent));
    }
  `,
})
export class PluginMark {
  readonly kind = input.required<string>();
  readonly agendaId = agendaId;
}
