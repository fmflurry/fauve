import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { GatewayConnection } from '@/connection/gateway-connection';
import { Preferences } from '@/core/preferences';
import { appRunnerUrl, appTheme, clampAppHeight } from '@/modules/bots/core/rules/app-runner';

@Component({
  selector: 'fauve-app-block',
  templateUrl: './app-block.component.html',
  styleUrl: './app-block.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppBlock {
  protected readonly tr = translate;

  private readonly connection = inject(GatewayConnection);
  private readonly preferences = inject(Preferences);
  private readonly sanitizer = inject(DomSanitizer);

  readonly source = input.required<string>();
  readonly title = input<string | null>(null);

  readonly running = signal(false);
  readonly showSource = signal(false);
  readonly height = signal(320);
  readonly label = computed(() => this.title() ?? translate('Interactive app'));
  readonly src = computed<SafeResourceUrl | null>(() => {
    const url = appRunnerUrl(this.connection.url());
    return url === null ? null : this.sanitizer.bypassSecurityTrustResourceUrl(url);
  });
  private readonly frame = viewChild<ElementRef<HTMLIFrameElement>>('frame');
  private delivered = false;

  constructor() {
    effect(() => {
      this.src();
      this.delivered = false;
    });
    const listener = (event: MessageEvent): void => this.onMessage(event);
    window.addEventListener('message', listener);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('message', listener));
  }

  run(): void {
    this.delivered = false;
    this.height.set(320);
    this.running.set(true);
  }

  stop(): void {
    this.running.set(false);
  }

  toggleSource(): void {
    this.showSource.update((shown) => !shown);
  }

  private onMessage(event: MessageEvent): void {
    const target = this.frame()?.nativeElement.contentWindow ?? null;
    if (target === null || event.source !== target) {
      return;
    }
    const data: unknown = event.data;
    if (typeof data !== 'object' || data === null) {
      return;
    }
    if ('fauveAppReady' in data && !this.delivered) {
      this.delivered = true;
      target.postMessage(
        { fauveApp: this.source(), theme: appTheme(this.preferences.theme().colors) },
        '*',
      );
    } else if ('fauveAppHeight' in data) {
      this.height.set(clampAppHeight(data.fauveAppHeight));
    }
  }
}
