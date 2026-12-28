import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { translate } from '@/core/i18n';

@Component({
  selector: 'fauve-plugin-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'status', '[attr.data-shape]': 'shape()' },
  templateUrl: './plugin-skeleton.component.html',
  styleUrl: './plugin-skeleton.component.css',
})
export class PluginSkeleton {
  protected readonly tr = translate;
  readonly shape = input<'rows' | 'tiles' | 'calendar' | 'details' | 'progress'>('rows');
  protected readonly days = Array.from({ length: 35 });
}
