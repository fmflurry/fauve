import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { Discovery } from '@/connection/gateway-discovery';

@Component({
  selector: 'fauve-gateway-finder',
  templateUrl: './gateway-finder.component.html',
  styleUrl: './gateway-finder.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GatewayFinder {
  protected readonly tr = translate;

  readonly result = input.required<Discovery | null>();
  readonly selected = input.required<string>();
  readonly disabled = input(false);
  readonly linked = input(false);
  readonly retry = output<void>();
  readonly choose = output<string>();
}
