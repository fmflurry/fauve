import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { evaluatePluginImport, type UserPluginManifest } from '@fauve/shared';

@Component({
  selector: 'fauve-plugin-import-review',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: 'details strong {display:block;font-size:.88rem;} details p {font-size:.84rem;}',
  styleUrl: './user-plugins.css',
  templateUrl: './plugin-import-review.component.html',
})
export class PluginImportReview {
  protected readonly tr = translate;

  readonly expanded = input(false);
  readonly manifest = input.required<UserPluginManifest>();
  readonly report = computed(() => evaluatePluginImport(this.manifest()));
  effect(a: UserPluginManifest['actions'][number]) {
    const field = this.manifest().fields.find((f) => f.key === a.field)!;
    const target = '« ' + field.label + ' » (' + field.key + ')';
    if (a.operation === 'toggle') return translate('Toggle checkbox {0}', target);
    if (a.operation === 'increment') return translate('Add {0} to {1}', a.value, target);
    const value =
      typeof a.value === 'boolean' ? (a.value ? translate('Yes') : translate('No')) : a.value;
    return translate('Replace {0} with “{1}”', target, value);
  }
}
