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
  percentLabel,
  resetLabel,
  valueLabel,
  windowLabel,
} from '@/modules/bots/core/rules/provider-usage-view';

const popoverWidthRem = 17;
const popoverInsetRem = 4.25;

type MeterRow = {
  readonly key: string;
  readonly label: string;
  readonly percent: string;
  readonly reset: string;
  readonly usedPercent: number;
  readonly name: string;
  readonly valueText: string;
};

type ProviderRow = {
  readonly id: ProviderUsage['id'];
  readonly label: string;
  readonly state: ProviderUsage['state'];
  readonly message: string | null;
  readonly canSignIn: boolean;
  readonly meters: MeterRow[];
};

@Component({
  imports: [HarnessLogo],
  selector: 'fauve-provider-usage',
  templateUrl: './provider-usage.component.html',
  styleUrl: './provider-usage.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:resize)': 'onResize()' },
})
export class ProviderUsagePanel {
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
      message: provider.message,
      canSignIn: provider.canSignIn,
      meters: provider.windows.map((window) => meterRow(provider, window, now)),
    }));
  });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  constructor() {
    this.facade.load();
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

function meterRow(provider: ProviderUsage, window: ProviderUsageWindow, now: number): MeterRow {
  return {
    key: window.id,
    label: windowLabel(window.id),
    percent: percentLabel(window),
    reset: resetLabel(window, now),
    usedPercent: window.usedPercent,
    name: `${provider.label} ${windowLabel(window.id)}`,
    valueText: valueLabel(window, now),
  };
}
