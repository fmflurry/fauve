import { HarnessLogo } from '../harness-logo.directive';
import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
  computed,
  inject,
  signal,
  DestroyRef,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { HarnessGuide } from './harness-guide.component';
import { FormsModule } from '@angular/forms';
import { coderEfforts, coderSnapshot, type CoderEdit, type CoderSnapshot } from '@fauve/shared';
import { CoderDiscovery } from '@/connection/coder-discovery';
import { GatewayConnection, isTauriRuntime } from '@/connection/gateway-connection';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

type Machine = CoderSnapshot['machines'][number];
type Project = CoderSnapshot['targets'][number];

@Component({
  selector: 'fauve-coder-settings',
  imports: [HarnessLogo, FormsModule, HarnessGuide, DatePipe],
  templateUrl: './coder-settings.component.html',
  styleUrl: './coder-settings.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CoderSettings {
  protected readonly tr = translate;

  readonly picker = input(false);
  readonly added = output<string>();
  private api = inject(GatewayEndpoint);
  private connection = inject(GatewayConnection);
  readonly discovery = inject(CoderDiscovery);
  readonly native = isTauriRuntime();
  readonly client = this.native && this.connection.mode() === 'client';
  profileName = '';
  profileCloud = false;
  profileArgs = '';
  async register(remove = false) {
    const id = (this.profileCloud ? 'cloud-' : 'local-') + this.profileName.trim();
    const args = this.profileArgs
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    this.error.set('');
    this.saving.set(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      if (await invoke<boolean>('coder_profile', { id, args, remove })) {
        this.profileName = '';
        this.profileArgs = '';
        await this.reload(true);
      }
    } catch (error) {
      this.error.set(String(error));
    } finally {
      this.saving.set(false);
    }
  }
  readonly data = signal<CoderSnapshot | null>(null);
  readonly draft = signal<CoderEdit | null>(null);
  readonly selected = computed(() =>
    this.data()?.machines.find((m) => m.id === this.draft()?.machineId),
  );
  readonly provider = computed(() =>
    this.selected()?.agents.find((a) => a.id === this.draft()?.agent),
  );
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly editing = signal(false);
  readonly removing = signal('');
  readonly scanning = computed(() =>
    this.data()?.machines.some((m) => m.agents.some((a) => a.state === 'checking')),
  );
  private revision = '';
  private sequence = 0;
  private gateway = this.connection.activeId();
  constructor() {
    void this.reload();
    const timer = setInterval(() => {
      if (!this.saving() && !this.loading() && !document.hidden) void this.reload(false, true);
    }, 4000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      this.sequence++;
    });
  }
  async efforts(target: string, model: string) {
    const params = new URLSearchParams({ target, model });
    const result = await this.api.get('/v1/coder/efforts?' + params);
    return coderEfforts.parse(result);
  }
  async reload(refresh = false, silent = false) {
    const seq = ++this.sequence;
    if (this.gateway !== this.connection.activeId()) {
      this.gateway = this.connection.activeId();
      this.data.set(null);
      this.draft.set(null);
      this.removing.set('');
      this.notice.set('');
      this.error.set('');
    }
    if (!silent) {
      this.loading.set(true);
      this.error.set('');
      this.notice.set('');
    }
    try {
      const state = coderSnapshot.parse(
        await this.api.get('/v1/coder' + (refresh ? '?refresh=1' : '')),
      );
      if (seq !== this.sequence || this.gateway !== this.connection.activeId()) return;
      this.data.set(state);
      if (!this.draft() && !this.removing()) this.error.set('');
      if (!silent && refresh)
        this.notice.set(translate('Scan requested. Connected machines update automatically.'));
    } catch (e) {
      if (seq === this.sequence && (!silent || !this.data()))
        this.error.set(e instanceof Error ? e.message : translate('Could not load projects.'));
    } finally {
      if (seq === this.sequence) this.loading.set(false);
    }
  }
  start(machine?: Machine, project?: Project) {
    const current = machine ?? this.data()?.machines.find((m) => m.online && m.agents.length);
    this.error.set('');
    this.notice.set('');
    this.removing.set('');
    this.editing.set(!!project);
    this.revision = this.data()?.revision ?? '';
    this.draft.set({
      id: project?.id ?? '',
      project: project?.project ?? '',
      machineId: project?.machineId ?? current?.id ?? 'gateway',
      directory: project?.directory ?? '',
      agent: project?.agent ?? current?.agents[0]?.id ?? '',
      model: project?.model,
      effort: project?.effort,
      bestFor: project?.bestFor,
    });
  }
  update(fields: Partial<CoderEdit>) {
    this.draft.update((d) => (d ? { ...d, ...fields } : null));
  }
  machine(id: string) {
    const agent = this.data()?.machines.find((m) => m.id === id)?.agents[0]?.id ?? '';
    this.update({ machineId: id, directory: '', agent, model: undefined, effort: undefined });
  }
  name(value: string) {
    const draft = this.draft();
    if (!draft) return;
    this.update({
      project: value,
      ...(!this.editing() && (!draft.id || draft.id === this.slug(draft.project))
        ? { id: this.slug(value) }
        : {}),
    });
  }
  private slug(value: string) {
    return value
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 63)
      .replace(/-$/, '');
  }
  async browse() {
    const machine = this.selected();
    if (!this.native || !machine || machine.id !== this.data()?.self) return;
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const dir = await open({
        directory: true,
        multiple: false,
        title: translate('Choose a project folder'),
      });
      if (typeof dir === 'string' && this.selected()?.id === machine.id) {
        this.update({ directory: dir });
        if (!this.draft()?.project) this.name(dir.split('/').pop() ?? '');
      }
    } catch {
      this.error.set(translate('Enter the full path to the folder.'));
    }
  }
  confirmRemove(id: string) {
    this.draft.set(null);
    this.removing.set(id);
    this.revision = this.data()?.revision ?? '';
  }
  readonly harnessBusy = computed(
    () => this.loading() || this.saving() || !!this.draft() || !!this.removing(),
  );
  async changeHarness(
    state: CoderSnapshot,
    change:
      | { useHarness: boolean }
      | { autoUpdateHarness: boolean }
      | { checkHarness: true }
      | { installHarness: string },
  ) {
    if (this.saving() || this.gateway !== this.connection.activeId()) return;
    this.saving.set(true);
    this.error.set('');
    this.notice.set('');
    const seq = ++this.sequence;
    try {
      const result = await this.api.put('/v1/coder', {
        revision: state.revision,
        ...change,
      });
      if (seq === this.sequence && this.gateway === this.connection.activeId())
        this.data.set(coderSnapshot.parse(result));
    } catch (e) {
      this.error.set(
        e instanceof Error ? e.message : translate('Could not change the coding workflow.'),
      );
    } finally {
      this.saving.set(false);
    }
  }
  async save(remove?: string) {
    const draft = this.draft();
    if (this.saving() || (!remove && !draft) || this.gateway !== this.connection.activeId()) return;
    if (!remove && !this.editing() && this.data()?.targets.some((t) => t.id === draft?.id)) {
      this.error.set(translate('Choose a different shortcut. This one already exists.'));
      return;
    }
    this.saving.set(true);
    this.loading.set(false);
    this.sequence++;
    this.error.set('');
    try {
      const save = draft
        ? {
            ...draft,
            directory: draft.directory.trim().replace(/\/+$/, ''),
            bestFor: draft.bestFor?.trim() || undefined,
            model: draft.model?.trim() || undefined,
            effort: draft.effort?.trim() || undefined,
          }
        : undefined;
      const response = await this.api.put('/v1/coder', {
        revision: this.revision,
        ...(remove ? { remove } : { save }),
      });
      this.data.set(coderSnapshot.parse(response));
      if (!remove && draft) this.added.emit(draft.id);
      this.notice.set(
        remove
          ? translate('Destination removed. Your files are unchanged.')
          : translate('Saved. Ask Coder with /code [') +
              draft?.id +
              translate('] followed by a task.'),
      );
      this.removing.set('');
      this.draft.set(null);
    } catch (e) {
      this.error.set(
        e instanceof Error ? e.message : translate('Could not save this destination.'),
      );
    } finally {
      this.saving.set(false);
    }
  }
}
