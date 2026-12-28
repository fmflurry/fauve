import { translate } from '@/core/i18n';
import { PluginPanel } from './plugin-panel.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import {
  pluginActionValue,
  type UserPlugin,
  type UserPluginManifest,
  type PluginValues,
} from '@fauve/shared';

@Component({
  selector: 'fauve-plugin-preview',
  imports: [PluginPanel],
  styleUrl: './user-plugins.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './plugin-preview.component.html',
  styles: `
    section {
      background: var(--metal);
      box-shadow: var(--bevel);
    }
    strong {
      font-size: 1.15rem;
      flex: 1;
    }
    .bar small {
      color: var(--accent);
    }
    .reset {
      color: var(--muted);
      background: none;
      border: none;
    }
  `,
})
export class PluginPreview {
  protected readonly tr = translate;

  readonly manifest = input.required<UserPluginManifest>();
  readonly sample = input<PluginValues>({});
  readonly values = linkedSignal(() => this.initial());
  readonly panel = computed<UserPlugin>(() => ({
    manifest: this.manifest(),
    enabled: true,
    revision: 'preview',
    grants: [],
    rows: [{ id: 'sample', values: this.values() }],
  }));
  readonly changed = signal(false);
  readonly error = signal('');
  private initial(): PluginValues {
    return Object.fromEntries(
      this.manifest().fields.map((f) => [
        f.key,
        this.sample()[f.key] ??
          (f.type === 'number'
            ? 0
            : f.type === 'checkbox'
              ? false
              : f.type === 'date'
                ? new Date().toISOString().slice(0, 10)
                : f.type === 'multiline'
                  ? f.label + ' 1\n' + f.label + ' 2'
                  : f.label + ' (exemple)'),
      ]),
    );
  }
  reset() {
    this.values.set(this.initial());
    this.changed.set(false);
    this.error.set('');
  }
  tryAction(action: UserPluginManifest['actions'][number]) {
    const next = pluginActionValue(action, this.values()[action.field]);
    if (typeof next === 'number' && Math.abs(next) > 1e9) {
      this.error.set(translate('This value would exceed the allowed limit.'));
      return;
    }
    this.error.set('');
    this.values.update((values) => ({ ...values, [action.field]: next }));
    this.changed.set(true);
  }
}
