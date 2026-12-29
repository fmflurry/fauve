import { translate } from '@/core/i18n';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { getIdentifier } from '@tauri-apps/api/app';
import { openUrl } from '@tauri-apps/plugin-opener';
import { fauveVersion } from '@fauve/shared/version';
import { isTauriRuntime } from '@/connection/gateway-connection';
import { RestartAura } from './restart-aura';

const interval = 15 * 60 * 1000;

@Injectable({ providedIn: 'root' })
export class DesktopUpdates {
  private readonly destroy = inject(DestroyRef);
  private readonly aura = inject(RestartAura);
  private timer?: number;
  private lastCheck = 0;
  private stopWake?: () => void;
  readonly checking = signal(false);
  readonly standalone = signal(false);
  readonly clientCurrent = signal(false);
  // Only source builds without the native updater need the manual release link.
  readonly release = signal('');
  readonly ready = signal('');
  readonly dismissed = signal(false);
  readonly restarting = signal(false);
  readonly restartError = signal('');
  private checkAgain = false;
  readonly enabled = signal<boolean | null>(null);
  readonly saving = signal(false);
  readonly status = signal('');
  readonly saveError = signal('');

  constructor() {
    this.destroy.onDestroy(() => this.stop());
  }

  private stop(): void {
    window.clearInterval(this.timer);
    this.stopWake?.();
    this.stopWake = undefined;
  }

  private readonly wake = (): void => {
    if (!this.enabled() || this.ready() || this.destroy.destroyed) return;
    this.armTimer();
    if (Date.now() - this.lastCheck >= 10_000) void this.check();
  };

  private armTimer(): void {
    window.clearInterval(this.timer);
    this.timer = window.setInterval(() => void this.check(), interval);
  }

  async start(): Promise<void> {
    if (!isTauriRuntime() || this.enabled() !== null) return;
    try {
      const enabled = await invoke<boolean | null>('desktop_update_settings');
      if (this.destroy.destroyed) return;
      if (enabled === null) {
        this.standalone.set((await getIdentifier()) === 'app.fauve.client');
      } else {
        // The native updater becomes available after completing the setup wizard.
        this.standalone.set(false);
        this.release.set('');
        this.schedule(enabled);
      }
    } catch {
      // Older shells have no updater. Keep the existing version comparison.
    }
  }

  async select(value: string | null): Promise<void> {
    if (this.saving() || (value !== 'on' && value !== 'off')) return;
    this.saving.set(true);
    this.saveError.set('');
    try {
      const enabled = await invoke<boolean | null>('desktop_update_settings', {
        enabled: value === 'on',
      });
      if (enabled !== null && !this.destroy.destroyed) this.schedule(enabled);
    } catch {
      this.saveError.set(translate('Could not save your update preference. Try again.'));
    } finally {
      this.saving.set(false);
    }
  }

  private schedule(enabled: boolean): void {
    this.stop();
    this.enabled.set(enabled);
    this.clientCurrent.set(false);
    this.checkAgain = enabled && this.checking();
    this.ready.set('');
    this.restartError.set('');
    this.dismissed.set(false);
    this.status.set('');
    if (enabled) {
      // A suspended WebView can miss resume events. Check for a gap longer than
      // normal background timer throttling, even if the window stays hidden.
      let tick = Date.now();
      const heartbeat = window.setInterval(() => {
        const now = Date.now();
        if (now - tick > 90_000) this.wake();
        tick = now;
      }, 30_000);
      const subscription = listen('desktop-wake', this.wake).catch(() => undefined);
      document.addEventListener('resume', this.wake);
      this.stopWake = () => {
        window.clearInterval(heartbeat);
        document.removeEventListener('resume', this.wake);
        void subscription.then((unlisten) => unlisten?.());
      };
      this.armTimer();
      void this.check();
    }
  }

  /** Restarts into the staged version once the light has gone from `button` across the app. */
  async restart(button?: Element): Promise<void> {
    if (!this.ready() || this.restarting() || this.saving()) return;
    this.restarting.set(true);
    this.restartError.set('');
    try {
      // A golem at work refuses the restart here, before any light leaves the button.
      await invoke('desktop_update_restart_check');
      await this.aura.rise(button);
      await invoke('desktop_update_restart');
    } catch (error) {
      this.aura.fade();
      this.restartError.set(
        typeof error === 'string' ? error : translate('Could not restart Fauve.'),
      );
      this.restarting.set(false);
    }
  }

  async openRelease(): Promise<void> {
    const version = this.release();
    if (!version) return;
    try {
      await openUrl(`https://github.com/fmflurry/fauve/releases/tag/client-v${version}`);
    } catch {
      this.status.set(translate('Open failed'));
    }
  }

  async check(): Promise<void> {
    if (this.checking() || (!this.enabled() && !this.standalone()) || this.ready()) return;
    this.lastCheck = Date.now();
    this.checking.set(true);
    this.status.set(translate('Checking for desktop updates…'));
    try {
      if (this.standalone()) {
        this.release.set('');
        const { newerClientRelease } = await import('./client-release');
        const version = await newerClientRelease();
        this.release.set(version);
        this.clientCurrent.set(!version);
        this.status.set(
          version
            ? translate('Fauve {0} is available. Open the releases page.', version)
            : translate('Up to date · {0}', fauveVersion),
        );
        return;
      }
      const version = await invoke<string | null>('desktop_update_check');
      if (!this.enabled() || this.checkAgain) return;
      this.clientCurrent.set(!version);
      if (version) {
        this.ready.set(version);
        this.stop();
        this.status.set(translate('Fauve {0} will install when you quit.', version));
      } else {
        this.status.set(translate('You have the latest published desktop version.'));
      }
    } catch (error) {
      if ((this.enabled() || this.standalone()) && !this.checkAgain) {
        this.clientCurrent.set(false);
        this.status.set(
          typeof error === 'string' ? error : translate('Could not check for desktop updates.'),
        );
      }
    } finally {
      this.checking.set(false);
      if (this.checkAgain && !this.destroy.destroyed) {
        this.checkAgain = false;
        void this.check();
      }
    }
  }
}
