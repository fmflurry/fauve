import { translate } from '@/core/i18n';
import { Component, ChangeDetectionStrategy } from '@angular/core';

@Component({
  selector: 'fauve-completion-seal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: ` <div role="status" [attr.aria-label]="tr('Fauve ready')">
    <svg viewBox="0 0 340 162" aria-hidden="true" fill="none" stroke="currentColor">
      <defs>
        <filter id="ink">
          <feTurbulence type="fractalNoise" baseFrequency=".54" numOctaves="2" result="grain" />
          <feColorMatrix
            in="grain"
            type="matrix"
            values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 8 -3"
            result="inkMask"
          />
          <feComposite in="SourceGraphic" in2="inkMask" operator="in" />
        </filter>
      </defs>
      <g filter="url(#ink)">
        <rect x="7" y="7" width="326" height="148" rx="15" stroke-width="7" />
        <rect x="16" y="16" width="308" height="130" rx="10" stroke-width="2.5" />
        <path
          d="M37 45H85M255 45H303M39 102 53 84 67 102 53 120ZM273 102 287 84 301 102 287 120Z"
          stroke-width="4"
        />
        <g
          fill="currentColor"
          text-anchor="middle"
          stroke="none"
          font-family="monospace"
          font-weight="bold"
        >
          <text x="172" y="53" font-size="26" letter-spacing="5">FAUVE</text>
          <text x="170" y="123" font-size="63">{{ tr('READY') }}</text>
        </g>
      </g>
    </svg>
    <i></i><i></i><i></i><i></i>
  </div>`,
  styleUrl: './completion-seal.component.css',
})
export class CompletionSeal {
  protected readonly tr = translate;
}
