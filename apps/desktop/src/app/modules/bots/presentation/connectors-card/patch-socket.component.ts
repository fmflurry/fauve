import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type SocketState = 'off' | 'working' | 'waiting' | 'error' | 'on';

@Component({
  selector: 'fauve-patch-socket',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[attr.data-state]': 'state()' },
  template: ` <svg
    viewBox="0 0 70 42"
    stroke="#18181c"
    fill="none"
    stroke-width="2.4"
    stroke-linejoin="round"
    stroke-linecap="round"
  >
    <rect x="3" y="3" width="64" height="36" rx="8" fill="#303036" />
    <path d="M7 10Q7 7 11 7H60" stroke="#5d6069" stroke-width="1.6" />
    <path d="M20 7 32 14V28L20 35 8 28V14Z" fill="#ab774c" />
    <circle cx="20" cy="21" r="9" fill="#111115" />
    <circle cx="52" cy="21" r="8" fill="#161619" />
    <circle class="lamp" cx="52" cy="21" r="5" stroke="none" />
    <circle cx="51" cy="19" r="1.6" fill="#fff" opacity=".65" stroke="none" />
    <g class="lead">
      <path d="M20 22Q20 42 39 36" stroke-width="8" />
      <path d="M20 22Q20 42 39 36" stroke="#bf6e34" stroke-width="4" />
      <circle cx="20" cy="21" r="8" fill="#e69a54" />
      <path d="M16 19Q20 13 24 19" stroke="#ffdda5" />
    </g>
  </svg>`,
  styles: `
    :host {
      display: block;
      width: 3.5rem;
      flex: none;
      --lamp: #6b6d79;
    }
    svg {
      width: 100%;
      overflow: visible;
    }
    .lamp {
      fill: var(--lamp);
    }
    .lead {
      opacity: 0;
      transform: translate(-5px, 8px);
    }
    :host([data-state='on']) {
      --lamp: #69efd3;
    }
    :host([data-state='waiting']),
    :host([data-state='working']) {
      --lamp: #ffaf46;
    }
    :host([data-state='error']) {
      --lamp: #ff6963;
    }
    :host(:not([data-state='off'])) .lamp {
      filter: drop-shadow(0 0 4px var(--lamp));
    }
    :host([data-state='on']) .lead,
    :host([data-state='waiting']) .lead {
      opacity: 1;
      transform: none;
    }
    @media (prefers-reduced-motion: no-preference) {
      .lead {
        transition:
          opacity 0.22s,
          transform 0.33s ease-out;
      }
      :host([data-state='working']) .lamp {
        animation: contact 0.8s infinite alternate;
      }
      :host([data-state='waiting']) .lamp {
        animation: contact 2s infinite alternate;
      }
    }
    @keyframes contact {
      to {
        opacity: 0.42;
      }
    }
  `,
})
export class PatchSocket {
  readonly state = input.required<SocketState>();
}
