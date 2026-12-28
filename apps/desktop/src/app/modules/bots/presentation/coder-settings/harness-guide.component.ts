import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'fauve-harness-guide',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div>
      <strong>{{ tr('Harness Manifesto') }}</strong
      ><small>{{ tr('Optional') }}</small>
    </div>
    <p>
      {{
        tr(
          'Give Coder a second pass on every change. It plans the work, reviews edited comments and reports which checks passed and what still needs attention.'
        )
      }}
    </p>
    <ng-content />
  `,
  styles: `
    :host {
      display: block;
      padding: 0.9rem;
      border-radius: 0.8rem;
      background: color-mix(in srgb, var(--accent) 7%, transparent);
      border: 1px solid color-mix(in srgb, var(--accent) 26%, transparent);
    }
    div {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0.4rem;
    }
    strong {
      color: var(--accent);
      font-size: 1rem;
    }
    small {
      color: var(--muted);
    }
    p {
      margin: 0.4rem 0 0.75rem;
      color: var(--text);
      font-size: 0.86rem;
      line-height: 1.45;
    }
  `,
})
export class HarnessGuide {
  protected readonly tr = translate;
}
