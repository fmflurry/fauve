import { translate } from '@/core/i18n';
import { ActivatedRoute } from '@angular/router';
import {
  ChangeDetectionStrategy,
  OnInit,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';
import {
  defaultRecordsTemplate,
  defaultShoppingTemplate,
  readPluginTemplate,
  templateGuide,
  type PluginTemplate,
  type UserPlugin,
} from '@fauve/shared';
import { ShoppingFacade } from '@/modules/bots/application/facades/shopping.facade';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';

@Component({
  selector: 'fauve-plugin-appearance',
  host: { '[class.editing]': 'open()' },
  styleUrls: ['./user-plugins.css', './plugin-appearance.component.css'],
  templateUrl: './plugin-appearance.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PluginAppearance implements OnInit {
  protected readonly tr = translate;

  private readonly route = inject(ActivatedRoute).snapshot;
  ngOnInit() {
    if (
      this.route.fragment === 'appearance' &&
      this.route.queryParamMap.get('plugin') === (this.plugin()?.manifest.id ?? 'shopping')
    )
      this.begin();
  }
  private readonly destroyRef = inject(DestroyRef);
  readonly editing = input.required<boolean>();
  readonly plugin = input<UserPlugin>();
  readonly shop = inject(ShoppingFacade);
  readonly plugins = inject(UserPluginsFacade);
  readonly open = signal(false);
  readonly manual = signal(false);
  readonly idea = signal('');
  readonly source = signal('');
  readonly notice = signal('');
  readonly original = computed(() => {
    const p = this.plugin();
    return p ? defaultRecordsTemplate(p.manifest) : defaultShoppingTemplate;
  });
  readonly saved = computed(() => (this.plugin() ?? this.shop.list())?.template ?? this.original());
  readonly guide = computed(() => templateGuide(this.original()));
  readonly candidate = computed(() => readPluginTemplate(this.source(), this.plugin()?.manifest));
  readonly previewSummary = computed(() => {
    const t = this.candidate();
    if (!t) return '';
    const layout = { cards: translate('Cards'), list: translate('List'), grid: translate('Grid') }[
      t.layout
    ];
    if ('groupBy' in t) {
      const group = {
        none: translate('no grouping'),
        status: translate('by status'),
        aisle: translate('by aisle'),
      }[t.groupBy];
      return layout + ', ' + group + '.';
    }
    const fields = this.plugin()?.manifest.fields ?? [];
    return (
      layout +
      '. Champs dans l’ordre suivant. ' +
      t.fields.map((key) => fields.find((field) => field.key === key)?.label).join(', ')
    );
  });
  readonly recordsPreview = computed(() => {
    const t = this.open() && this.candidate();
    return t && 'fields' in t ? t : undefined;
  });
  readonly shoppingPreview = computed(() => {
    const t = this.open() && this.candidate();
    return t && 'groupBy' in t ? t : undefined;
  });
  readonly busy = computed(
    () =>
      this.plugins.drafting() ||
      (this.plugin() ? this.plugins.busy() : this.shop.pending().length > 0),
  );
  private readonly baseline = signal('');
  readonly stale = computed(() => this.baseline() !== JSON.stringify(this.saved()));
  readonly changed = computed(() => JSON.stringify(this.candidate()) !== this.baseline());
  readonly empty = computed(() => !(this.plugin()?.rows ?? this.shop.items()).length);

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.open()) this.plugins.cancelDraft();
    });
  }
  begin() {
    if (this.editing()) return;
    this.baseline.set(JSON.stringify(this.saved()));
    this.use(this.saved());
    this.manual.set(false);
    this.idea.set('');
    this.open.set(true);
  }
  close() {
    if (this.destroyRef.destroyed) return;
    this.plugins.cancelDraft();
    this.plugins.error.set('');
    this.notice.set('');
    this.open.set(false);
  }
  use(t: PluginTemplate) {
    this.plugins.error.set('');
    this.notice.set('');
    this.source.set(JSON.stringify(t, null, 2));
  }
  async propose() {
    const t = this.candidate();
    if (!t || !this.idea().trim() || this.busy()) return;
    this.notice.set('');
    const next = await this.plugins.draftTemplate(this.idea().trim(), t, this.plugin()?.manifest);
    if (!next) return;
    this.use(next);
    this.notice.set(
      JSON.stringify(next) === JSON.stringify(t)
        ? translate('The model kept the same display. Try a more specific request.')
        : translate('Preview updated. You can refine your request before saving.'),
    );
  }
  async save() {
    const t = this.candidate();
    if (!t || !this.changed() || this.stale() || this.busy()) return;
    const reset = JSON.stringify(t) === JSON.stringify(this.original());
    const p = this.plugin();
    const list = this.shop.list();
    if (p && 'fields' in t) {
      if (
        await this.plugins.change({
          type: 'template',
          pluginId: p.manifest.id,
          revision: p.revision,
          template: reset ? null : t,
        })
      )
        this.close();
    } else if (!p && list && 'groupBy' in t) {
      this.shop.change(
        { type: 'template', revision: list.revision, template: reset ? null : t },
        () => this.close(),
      );
    }
  }
}
