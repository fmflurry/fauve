import { translate } from '@/core/i18n';
import { PluginViewEditor, viewForFields } from './plugin-view-editor.component';
import { PluginImportReview } from './plugin-import-review.component';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  viewChild,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';
import {
  pluginAuthorGuide,
  pluginSample,
  readPluginManifest,
  userPluginManifest,
  type PluginValues,
  type UserPluginManifest,
} from '@fauve/shared';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';
import {
  pluginExamples,
  pluginSlug,
  type PluginExample,
} from '@/modules/bots/core/rules/plugin-examples';
import { PluginPreview } from './plugin-preview.component';

type Field = UserPluginManifest['fields'][number];
type Mode = 'idea' | 'form' | 'json';

@Component({
  selector: 'fauve-plugin-editor',
  imports: [PluginViewEditor, PluginImportReview, PluginPreview],
  templateUrl: './plugin-editor.component.html',
  styleUrls: ['./user-plugins.css', './plugin-editor.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PluginEditor {
  protected readonly tr = translate;

  readonly plugins = inject(UserPluginsFacade);
  readonly installed = output<string>();
  readonly guide = pluginAuthorGuide;
  readonly examples = pluginExamples;
  readonly idea = signal('');
  readonly previousIdea = signal('');
  readonly localExample = computed(() => this.examples.find((e) => e.idea === this.idea().trim()));
  private readonly step = viewChild<ElementRef<HTMLElement>>('step');
  readonly mode = signal<Mode>('idea');
  readonly preview = signal<UserPluginManifest | null>(null);
  readonly sample = signal<PluginValues>({});
  readonly source = signal('');
  readonly tooLarge = computed(
    () => this.source().length > 32768 || new TextEncoder().encode(this.source()).length > 32768,
  );
  readonly parsed = computed(() => readPluginManifest(this.tooLarge() ? '' : this.source()));
  readonly example = JSON.stringify(pluginSample, null, 2);
  readonly titleDraft = signal('');
  readonly descriptionDraft = signal('');
  readonly fields = signal<Field[]>([{ key: 'titre', label: 'Titre', type: 'text' }]);
  readonly types = ['text', 'multiline', 'number', 'checkbox', 'date'] as const;
  readonly duplicate = computed(() =>
    this.plugins.installed().some((p) => p.manifest.id === this.preview()?.id),
  );
  private original?: UserPluginManifest;
  private nextKey = 1;

  constructor() {
    afterRenderEffect(() => this.step()?.nativeElement.focus());
    inject(DestroyRef).onDestroy(() => this.plugins.cancelDraft());
  }
  switchMode(mode: Mode) {
    this.plugins.cancelDraft();
    this.plugins.error.set('');
    this.preview.set(null);
    this.mode.set(mode);
  }
  choose(example: PluginExample) {
    if (this.idea().trim() && !this.localExample()) this.previousIdea.set(this.idea());
    this.idea.set(example.idea);
    this.show(example.manifest, example.values);
  }
  restoreIdea() {
    this.idea.set(this.previousIdea());
    this.previousIdea.set('');
    this.switchMode('idea');
  }
  async generate() {
    const idea = this.idea().trim();
    if (!idea) return;
    const example = this.localExample();
    if (example) return this.choose(example);
    const draft = await this.plugins.draft(idea);
    if (draft) this.show(draft);
  }
  show(manifest: UserPluginManifest, sample: PluginValues = {}) {
    this.plugins.error.set('');
    this.sample.set(sample);
    this.preview.set(manifest);
  }
  setView(
    manifest: UserPluginManifest,
    view: UserPluginManifest['view'],
    calendar: UserPluginManifest['calendar'],
  ) {
    const next = { ...manifest, view, calendar };
    this.preview.set(next);
    if (this.mode() === 'json') this.source.set(JSON.stringify(next, null, 2));
  }
  customize(manifest: UserPluginManifest) {
    this.original = manifest;
    this.titleDraft.set(manifest.name);
    this.descriptionDraft.set(manifest.description);
    this.fields.set(manifest.fields);
    this.switchMode('form');
  }
  addField() {
    let key: string;
    do {
      key = 'champ' + ++this.nextKey;
    } while (this.fields().some((f) => f.key === key));
    this.fields.update((fields) => [...fields, { label: '', key, type: 'text' }]);
  }
  removeField(index: number) {
    this.fields.update((fields) => fields.filter((_, i) => i !== index));
  }
  update(index: number, label: string, type: string) {
    const kind = this.types.find((t) => t === type);
    if (kind)
      this.fields.update((fields) =>
        fields.map((f, i) =>
          i === index
            ? {
                ...f,
                label,
                optional: kind === 'text' || kind === 'multiline' ? f.optional : undefined,
                type: kind,
              }
            : f,
        ),
      );
  }
  build() {
    const name = this.titleDraft().trim();
    const description = this.descriptionDraft().trim() || name;
    const original = this.original;
    const fields = this.fields();
    const unchanged = (f: Field) =>
      original?.fields.some((o) => o.key === f.key && o.type === f.type);
    const actions =
      original?.actions.filter((a) => fields.some((f) => f.key === a.field && unchanged(f))) ?? [];
    for (const f of fields) {
      if (unchanged(f) || (f.type !== 'number' && f.type !== 'checkbox')) continue;
      let key = f.key;
      while (actions.some((a) => a.key === key)) key = 'action' + ++this.nextKey;
      actions.push({
        key,
        field: f.key,
        label: ((f.type === 'checkbox' ? 'Cocher · ' : '+1 · ') + f.label).slice(0, 48),
        ...(f.type === 'checkbox'
          ? { operation: 'toggle' as const }
          : { operation: 'increment' as const, value: 1 }),
      });
    }
    const result = userPluginManifest.safeParse({
      format: 1,
      id: name === original?.name ? original.id : pluginSlug(name),
      version: original?.version ?? '1.0.0',
      name,
      description,
      fields,
      calendar: original?.calendar,
      view: viewForFields(original?.view, fields),
      actions,
    });
    if (!result.success) {
      this.plugins.error.set(
        actions.length > 8
          ? translate('A plugin can have up to 8 buttons.')
          : translate('Check the name and each field label.'),
      );
      return;
    }
    const sample = Object.fromEntries(
      fields.filter(unchanged).map((f) => [f.key, this.sample()[f.key]]),
    );
    this.show(result.data, sample);
  }
  editJson(manifest: UserPluginManifest) {
    this.source.set(JSON.stringify(manifest, null, 2));
    this.switchMode('json');
  }
  async install(manifest: UserPluginManifest) {
    if (await this.plugins.change({ type: 'install', manifest })) this.installed.emit(manifest.id);
  }
  async importFile(file?: File) {
    if (!file) return;
    this.plugins.error.set('');
    if (file.size > 32768) {
      this.plugins.error.set(translate('File exceeds 32 KB.'));
      return;
    }
    try {
      this.source.set(await file.text());
    } catch {
      this.plugins.error.set(translate('Could not read the file. Try pasting its contents.'));
    }
  }
}
