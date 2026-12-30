import { HarnessLogo } from '../harness-logo.directive';
import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import type { AgentSignIn, AgentSummary, ModelList } from '@fauve/shared';
import { openExternal } from '@/context-menu/clipboard';
import type { ModelChoice } from '@/modules/bots/application/facades/bots.facade';
import type { ProviderSignIn } from '@/modules/bots/application/facades/provider-sign-in.facade';
import {
  Combobox,
  type ComboOption,
} from '@/modules/bots/presentation/combobox/combobox.component';
import {
  displayName,
  modelSections,
  modelSource,
  runningModelLabel,
} from '@/modules/bots/presentation/model-picker/model-sections';

@Component({
  selector: 'fauve-model-picker',
  imports: [HarnessLogo, NgTemplateOutlet, Combobox],
  templateUrl: './model-picker.component.html',
  styleUrls: ['./model-picker.component.css', './model-picker.companion.css'],
  host: { '[class.companion]': 'companion()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModelPicker {
  protected readonly tr = translate;

  readonly companion = input(false);
  readonly label = input.required<string>();
  readonly loading = input(false);
  readonly loadingEfforts = input(false);
  readonly agents = input<readonly AgentSummary[]>([]);
  readonly agentsFailed = input(false);
  readonly agent = input<string | null>(null);
  readonly browseAgent = input<string | null>(null);
  readonly browseList = input<ModelList | null>(null);
  readonly browseLoading = input(false);
  readonly browseModel = input<string | null>();
  readonly browseEffort = input<string | null>(null);
  readonly working = input(false);
  readonly preview = output<{ readonly agent: string; readonly model: string | null }>();
  readonly listError = input<string | null>(null);
  readonly browseError = input<string | null>(null);
  readonly shownError = computed(() =>
    this.browseAgent() !== null ? this.browseError() : this.listError(),
  );
  readonly retry = output();
  readonly listSignedOut = input(false);
  readonly browseSignedOut = input(false);
  readonly hostSignInAgents = input<readonly string[]>([]);
  readonly hostSignIn = input<ProviderSignIn | null>(null);
  readonly hostSignInStarted = output<string>();
  readonly hostSignInCode = output<string>();
  readonly hostSignInDone = output();
  readonly hostSignInCancelled = output();
  readonly browsed = output<string | null>();
  readonly chosen = output<{ readonly agent: string; readonly model: string | null }>();
  readonly list = input<ModelList | null>(null);
  readonly value = input<string | null>(null);
  readonly picked = output<string | null>();
  readonly effort = input<string | null>(null);
  readonly effortPicked = output<string | null>();
  readonly accountsRequested = output<string>();
  readonly signIns = input<Readonly<Record<string, readonly AgentSignIn[]>>>({});
  readonly signingIn = input<string | null>(null);
  readonly signInError = input<string | null>(null);
  readonly signInsFailed = input<Readonly<Record<string, string>>>({});
  readonly signedIn = output<{
    readonly agent: string;
    readonly account: string;
    readonly key: string;
  }>();
  readonly saving = input<ModelChoice | null>(null);
  readonly saveError = input<string | null>(null);

  readonly current = computed(() => this.agent() ?? this.list()?.provider ?? null);
  readonly currentAgent = computed(
    () => this.agents().find((entry) => entry.id === this.current()) ?? null,
  );
  readonly shownAgent = computed(() => this.browseAgent() ?? this.current());
  readonly shownList = computed(() =>
    this.browseAgent() === null ? this.list() : this.browseList(),
  );
  readonly shownLabel = computed(
    () => this.agents().find((entry) => entry.id === this.shownAgent())?.label ?? this.label(),
  );
  readonly offerHostSignIn = computed(() => {
    const agent = this.shownAgent();
    const signedOut = this.browseAgent() !== null ? this.browseSignedOut() : this.listSignedOut();
    return signedOut && agent !== null && this.hostSignInAgents().includes(agent);
  });
  readonly shownHostSignIn = computed(() => {
    const session = this.hostSignIn();
    return session !== null && session.agent === this.shownAgent() ? session : null;
  });
  private readonly menuOpen = signal(false);
  private readonly visibleProvider = computed(() => {
    if (!this.menuOpen()) {
      return null;
    }
    const id = this.shownAgent();
    return this.agents().some((agent) => agent.id === id && agent.installed) ? id : null;
  });

  constructor() {
    effect(() => {
      const agent = this.visibleProvider();
      if (agent !== null) {
        untracked(() => this.accountsRequested.emit(agent));
      }
    });
  }

  readonly accounts = computed(() => {
    const agent = this.shownAgent();
    return agent === null ? [] : (this.signIns()[agent] ?? []);
  });
  readonly signInsFailure = computed(() => {
    const agent = this.shownAgent();
    return agent === null ? null : (this.signInsFailed()[agent] ?? null);
  });
  readonly reloading = computed(() => {
    const saving = this.saving();
    return this.browseAgent() !== null
      ? this.browseLoading()
      : this.loadingEfforts() ||
          (saving !== null && (saving.agent !== undefined || saving.model !== undefined));
  });
  readonly shownEffort = computed(() => {
    if (this.browseAgent() !== null) return this.browseEffort();
    const saving = this.saving()?.effort;
    return saving === undefined ? this.effort() : saving;
  });
  readonly bareProvider = computed(
    () =>
      this.browseAgent() !== null &&
      !this.browseLoading() &&
      this.browseError() === null &&
      (this.browseList()?.models.length ?? 0) === 0,
  );

  // An effort refresh returns a fresh copy of the whole catalog. Keep the
  // combobox's search index if the visible models and their order didn't change.
  private readonly catalog = computed(
    () => {
      const list = this.shownList();
      if (!list) return null;
      const { provider, defaultId, models } = list;
      return { provider, defaultId, models };
    },
    {
      equal: (a, b) =>
        a === b ||
        (a !== null &&
          b !== null &&
          a.provider === b.provider &&
          a.defaultId === b.defaultId &&
          a.models.length === b.models.length &&
          a.models.every(
            ({ id, label }, i) => id === b.models[i]?.id && label === b.models[i]?.label,
          )),
    },
  );

  readonly modelOptions = computed((): ComboOption[] => {
    const list = this.catalog();
    if (list === null) {
      return [];
    }
    return modelSections(list.provider, list.models).flatMap((section) =>
      section.models.map((model) => {
        const isDefault = model.id === list.defaultId;
        const goFree =
          list.provider === 'opencode' &&
          section.name === 'Free' &&
          modelSource(model) === 'opencode-go';
        return {
          id: isDefault ? null : model.id,
          label: displayName(model),
          keywords: model.id,
          ...(section.name === '' ? {} : { section: section.name }),
          ...(isDefault ? { badge: 'default' } : goFree ? { badge: 'Go' } : {}),
        };
      }),
    );
  });
  readonly modelValue = computed(() => {
    if (this.browseAgent() !== null) {
      const model = this.browseModel();
      return model === undefined ? '' : model;
    }
    const saving = this.saving()?.model;
    const id = saving === undefined ? this.value() : saving;
    return id === this.shownList()?.defaultId ? null : id;
  });

  readonly effortOptions = computed((): ComboOption[] => {
    const list = this.shownList();
    const fallback = list?.defaultEffort ?? null;
    const named = list?.efforts.find((entry) => entry.id === fallback)?.label ?? fallback;
    return [
      {
        id: null,
        label: named === null ? translate('Default') : translate('Default ({0})', named),
      },
      ...(list?.efforts ?? []).map((entry) => ({ id: entry.id, label: entry.label })),
    ];
  });

  readonly modelLabel = computed(() => {
    const list = this.list();
    const fallback =
      this.companion() && (this.current() || this.effort()) ? translate('Default') : this.label();
    return runningModelLabel(list, this.value(), fallback);
  });

  readonly effortLabel = computed(() => {
    if (this.loadingEfforts()) return null;
    const list = this.list();
    const id = this.effort() ?? list?.defaultEffort ?? null;
    if (id === null) return this.companion() && list?.efforts.length ? translate('Default') : null;
    return list?.efforts.find((entry) => entry.id === id)?.label ?? id;
  });

  readonly harnessLabel = computed(() => {
    if (!this.companion()) return null;
    const harness = this.currentAgent()?.label ?? this.current();
    return harness && harness !== this.modelLabel() ? harness : null;
  });
  readonly brainLabel = computed(() =>
    [this.harnessLabel(), this.modelLabel(), this.effortLabel()].filter(Boolean).join(' · '),
  );

  pickAgent(agent: AgentSummary): void {
    if (!agent.installed || this.loading() || agent.id === this.shownAgent()) {
      return;
    }
    this.browsed.emit(agent.id === this.current() ? null : agent.id);
  }

  pickModel(model: string | null): void {
    const browsing = this.browseAgent();
    if (browsing !== null) {
      this.preview.emit({ agent: browsing, model });
    } else if (model !== this.value()) {
      this.picked.emit(model);
    }
  }

  useProvider(): void {
    const agent = this.browseAgent();
    if (agent !== null) {
      this.chosen.emit({ agent, model: this.browseModel() ?? null });
    }
  }

  submitSignIn(event: Event, account: AgentSignIn): void {
    event.preventDefault();
    const agent = this.shownAgent();
    const form = event.target instanceof HTMLFormElement ? event.target : null;
    const field = form?.elements.namedItem('key');
    if (agent === null || !(field instanceof HTMLInputElement)) {
      return;
    }
    const key = field.value.trim();
    if (key === '') {
      return;
    }
    this.signedIn.emit({ agent, account: account.id, key });
    field.value = '';
  }

  startHostSignIn(): void {
    const agent = this.shownAgent();
    if (agent !== null) {
      this.hostSignInStarted.emit(agent);
    }
  }

  openSignInPage(event: Event, url: string): void {
    event.preventDefault();
    if (URL.canParse(url) && new URL(url).protocol === 'https:') {
      openExternal(url).catch(() => undefined);
    }
  }

  submitHostCode(event: Event): void {
    event.preventDefault();
    const form = event.target instanceof HTMLFormElement ? event.target : null;
    const field = form?.elements.namedItem('code');
    if (!(field instanceof HTMLInputElement) || field.value.trim() === '') {
      return;
    }
    this.hostSignInCode.emit(field.value);
    field.value = '';
  }

  openKeyPage(event: Event, account: AgentSignIn): void {
    event.preventDefault();
    openExternal(account.keyUrl).catch(() => undefined);
  }

  onToggle(event: Event): void {
    this.menuOpen.set((event as ToggleEvent).newState === 'open');
    if (!this.menuOpen() && this.browseAgent() !== null && this.saving() === null) {
      this.browsed.emit(null);
    }
  }

  pickEffort(effort: string | null): void {
    if (effort !== this.shownEffort()) {
      this.effortPicked.emit(effort);
    }
  }
}
