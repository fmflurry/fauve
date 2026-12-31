import {
  DestroyRef,
  Injectable,
  InjectionToken,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { compareVersions, fauveVersion } from '@fauve/shared';
import {
  GatewayConnection,
  hostedGatewayUrl,
  isTauriRuntime,
} from '@/connection/gateway-connection';
import { ReloadGuard } from '@/core/reload-guard';
import { appFreshness, type AppFreshness, type AppSource } from '@/core/rules/app-freshness.rule';

type ServerBuild = { version: string; sha: string | null; master: string | null };

export const PAGE_RELOAD = new InjectionToken<() => void>('PAGE_RELOAD', {
  providedIn: 'root',
  factory: () => () => window.location.reload(),
});

const reloadedForKey = 'fauve.reloadedFor';

@Injectable({ providedIn: 'root' })
export class UpdateCheck {
  private readonly connection = inject(GatewayConnection);
  private readonly reloadPage = inject(PAGE_RELOAD);
  private readonly guard = inject(ReloadGuard);
  private readonly latestState = signal<string | null>(null);
  private readonly masterState = signal<string | null>(null);
  private readonly freshnessState = signal<AppFreshness>('current');
  private started = false;
  private checks = 0;

  private readonly deferredKey = computed(
    () => `fauve.updateLater.${this.connection.activeId()}.${this.latest()}.${this.appVersion}`,
  );
  private readonly serverDeferredKey = computed(
    () =>
      `fauve.serverUpdateLater.${this.connection.activeId()}.${this.latest()}.${this.serverTarget()}`,
  );
  private readonly dismissed = signal<readonly string[]>([]);
  readonly deferred = computed(() => this.isDismissed(this.deferredKey()));
  readonly serverDeferred = computed(() => this.isDismissed(this.serverDeferredKey()));

  readonly appVersion = fauveVersion;
  readonly latest = this.latestState.asReadonly();
  readonly freshness = this.freshnessState.asReadonly();
  /** What a server update installs: master, or at least the version of this app. */
  readonly serverTarget = computed(() => {
    const master = this.masterState();
    return master !== null && compareVersions(master, fauveVersion) > 0 ? master : fauveVersion;
  });
  readonly serverBehind = computed(() => {
    const server = this.latestState();
    return server !== null && compareVersions(server, this.serverTarget()) < 0;
  });
  // Only the gateway serving this page can deliver a new build on reload.
  readonly available = computed(() => this.freshness() === 'reload');

  constructor() {
    const onVisible = (): void => {
      if (this.started && document.visibilityState !== 'hidden') {
        void this.refresh();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', onVisible));
    let shownFor: string | null | undefined;
    effect(() => {
      const active = JSON.stringify([this.connection.activeId(), this.connection.current()]);
      const changed = shownFor !== undefined && shownFor !== active;
      shownFor = active;
      untracked(() => {
        if (changed && this.started) {
          this.latestState.set(null);
          this.masterState.set(null);
          this.freshnessState.set('current');
          void this.refresh();
        }
      });
    });
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    void this.refresh();
  }

  later(): void {
    this.dismiss(this.deferredKey());
  }

  laterServer(): void {
    this.dismiss(this.serverDeferredKey());
  }

  private isDismissed(key: string): boolean {
    return this.dismissed().includes(key) || readSession(key) === '1';
  }

  private dismiss(key: string): void {
    this.dismissed.update((keys) => [...keys, key]);
    writeSession(key, '1');
  }

  reload(): void {
    if (appSource(this.connection.current()) !== 'this-server') return;
    const latest = this.latestState();
    if (latest !== null) {
      writeSession(reloadedForKey, latest);
    }
    this.reloadPage();
  }

  async refresh(expectedSha?: string): Promise<ServerBuild | null> {
    const check = ++this.checks;
    const base = this.connection.current();
    const build = await this.serverBuild(base);
    if (!build || check !== this.checks || this.connection.current() !== base) {
      return null;
    }
    if (expectedSha && expectedSha !== build.sha) {
      return build;
    }
    const { version } = build;
    this.latestState.set(version);
    this.masterState.set(build.master);
    const freshness = appFreshness({
      appVersion: fauveVersion,
      serverVersion: version,
      source: appSource(base),
      reloadedFor: readSession(reloadedForKey),
    });
    this.freshnessState.set(freshness);
    if (
      freshness === 'reload' &&
      !this.deferred() &&
      !this.guard.busy() &&
      writeSession(reloadedForKey, version)
    ) {
      this.reloadPage();
    }
    return build;
  }

  private async serverBuild(base: string): Promise<ServerBuild | null> {
    try {
      const token = this.connection.token();
      const response = await fetch(`${base.replace(/\/+$/, '')}/health`, {
        signal: AbortSignal.timeout(10_000),
        cache: 'no-store',
        headers: token.length === 0 ? {} : { authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        return null;
      }
      const payload: unknown = await response.json();
      if (
        typeof payload !== 'object' ||
        payload === null ||
        !('version' in payload) ||
        ('ok' in payload && payload.ok !== true)
      ) {
        return null;
      }
      const version = (payload as { version: unknown }).version;
      const sha = 'sha' in payload && typeof payload.sha === 'string' ? payload.sha : null;
      const master =
        'masterVersion' in payload && typeof payload.masterVersion === 'string'
          ? payload.masterVersion
          : null;
      return typeof version === 'string' && version.length > 0 ? { version, sha, master } : null;
    } catch {
      return null;
    }
  }
}

function appSource(base: string): AppSource {
  if (isTauriRuntime()) return 'none';
  const served = hostedGatewayUrl();
  if (served === null) {
    return 'none';
  }
  try {
    return new URL(base).origin === served ? 'this-server' : 'another-server';
  } catch {
    return 'another-server';
  }
}

function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string): boolean {
  try {
    sessionStorage.setItem(key, value);
    return sessionStorage.getItem(key) === value;
  } catch {
    return false;
  }
}
