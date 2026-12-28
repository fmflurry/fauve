import { ChangeDetectionStrategy, Component, input } from '@angular/core';

const colors = ['#ffa64c', '#65ead4', '#ae96ff', '#ff7c68', '#86c6ff', '#f2d077'];
export function capsuleColor(index: number): string {
  return colors[index % colors.length] ?? '#aaa';
}

@Component({
  selector: 'fauve-workshop',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './workshop.component.html',
  styleUrl: './workshop.component.css',
  host: {
    'aria-hidden': 'true',
    '[attr.data-scene]': 'scene()',
    '[style.--energy]': 'color()',
    '[class.charging]': 'charging()',
    '[class.powered]': 'powered()',
  },
})
export class Workshop {
  readonly scene = input.required<'vault' | 'locking' | 'core'>();
  readonly color = input('#ffa64c');
  readonly charging = input(false);
  readonly powered = input(false);
  readonly revision = input(0);
}
