import { HarnessLogo } from '../harness-logo.directive';
import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import type { ProviderUsage, ProviderUsageWindow } from '@fauve/shared';
import { openExternal } from '@/context-menu/clipboard';
import {
  ProviderUsageFacade,
  type ProviderSignIn,
} from '@/modules/bots/application/facades/provider-usage.facade';
import {
  meterLabels,
  providerMessage,
  windowLabel,
} from '@/modules/bots/core/rules/provider-usage-view';

const popoverWidthRem = 17;
const popoverInsetRem = 4.25;

type MeterRow = ReturnType<typeof meterLabels> & {
  readonly key: string;
  readonly label: string;
  readonly usedPercent: number;
  readonly name: string;
};

type ProviderRow = {
  readonly id: ProviderUsage['id'];
  readonly label: string;
  readonly state: ProviderUsage['state'];
  readonly message: string | null;
  readonly canSignIn: boolean;
  readonly groups: { label: string | null; meters: MeterRow[] }[];
};

@Component({
  imports: [HarnessLogo],
  selector: 'fauve-provider-usage',
  templateUrl: './provider-usage.component.html',
  styleUrls: ['./provider-usage.component.css', './provider-usage.inline.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:resize)': 'onResize()' },
})
export class ProviderUsagePanel implements OnInit {
  readonly companion = input(false);
  readonly inline = input(false);
  protected readonly tr = translate;

  private static nextId = 0;
  private readonly facade = inject(ProviderUsageFacade);
  readonly popoverId = `fauve-providers-${ProviderUsagePanel.nextId++}`;
  readonly codeId = `${this.popoverId}-code`;
  readonly providers = this.facade.providers;
  readonly loading = this.facade.loading;
  readonly error = this.facade.error;
  readonly signIn = this.facade.signIn;
  private readonly trigger = viewChild.required<ElementRef<HTMLElement>>('trigger');
  private readonly popover = viewChild.required<ElementRef<HTMLElement>>('popover');
  private readonly openState = signal(false);
  readonly open = this.openState.asReadonly();
  private readonly nowState = signal(Date.now());
  readonly rows = computed<ProviderRow[]>(() => {
    const now = this.nowState();
    return this.providers().map((provider) => ({
      id: provider.id,
      label: provider.label,
      state: provider.state,
      message: providerMessage(provider),
      canSignIn: provider.canSignIn,
      groups: [
        ...(provider.windows.length ? [{ label: null, windows: provider.windows }] : []),
        ...(provider.groups ?? []),
      ].map(({ label, windows }) => ({
        label,
        meters: windows.map((window) => meterRow(provider, window, now, label)),
      })),
    }));
  });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  constructor() {
    const timer = setInterval(() => this.nowState.set(Date.now()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    let before: ProviderSignIn | null = null;
    effect(() => {
      const current = this.signIn();
      const was = before;
      before = current;
      if (current?.phase === 'waiting' && was?.phase === 'starting') {
        this.focusSoon(current.url === null ? '.sign-in .action' : '.sign-in .page-link');
      } else if (current?.phase === 'waiting' && was?.phase === 'finishing') {
        this.focusSoon(current.needsCode ? '.sign-in .code' : '.sign-in .done');
      }
    });
  }

  ngOnInit(): void {
    if (this.inline()) this.facade.reload();
    else this.facade.load();
  }

  place(): void {
    const rect = this.trigger().nativeElement.getBoundingClientRect();
    const style = this.popover().nativeElement.style;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const width = Math.min(popoverWidthRem * rem, window.innerWidth - popoverInsetRem * rem);
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    const bottom = Math.max(8, Math.round(window.innerHeight - (rect.top - 8)));
    style.left = `${Math.round(left)}px`;
    style.right = 'auto';
    style.bottom = `${bottom}px`;
    style.maxHeight = `${Math.max(0, window.innerHeight - bottom - 8)}px`;
  }

  onResize(): void {
    if (this.open()) {
      this.place();
    }
  }

  onToggle(event: ToggleEvent): void {
    const open = event.newState === 'open';
    this.openState.set(open);
    if (open) {
      this.nowState.set(Date.now());
      this.facade.reload();
    }
  }

  refresh(): void {
    this.facade.refresh();
  }

  startSignIn(agent: string): void {
    this.facade.startSignIn(agent);
  }

  openPage(event: Event, url: string): void {
    event.preventDefault();
    if (URL.canParse(url) && new URL(url).protocol === 'https:') {
      openExternal(url).catch(() => undefined);
    }
  }

  submitCode(event: Event, field: HTMLInputElement): void {
    event.preventDefault();
    this.facade.submitCode(field.value);
  }

  confirmSignIn(): void {
    this.facade.confirmSignIn();
  }

  cancelSignIn(): void {
    const agent = this.signIn()?.agent;
    this.facade.cancelSignIn();
    if (agent !== undefined) {
      this.focusSoon(`[data-sign-in][data-agent="${CSS.escape(agent)}"]`);
    }
  }

  private focusSoon(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }
}

function meterRow(
  provider: ProviderUsage,
  window: ProviderUsageWindow,
  now: number,
  group: string | null,
): MeterRow {
  const label = windowLabel(window.id);
  return {
    key: window.id,
    label,
    ...meterLabels(window, now),
    usedPercent: window.usedPercent,
    name: [provider.label, group, label].filter(Boolean).join(' '),
  };
}
