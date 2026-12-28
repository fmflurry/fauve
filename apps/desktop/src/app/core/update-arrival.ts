import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { compareVersions, fauveVersion } from '@fauve/shared/version';
import { connectionsStorageKey, parseBook } from '@/connection/connection-book';
import { hostedGatewayUrl, isTauriRuntime } from '@/connection/gateway-connection';
import { RestartAura } from './restart-aura';

const versionKey = 'fauve.lastAppVersion';

/** A staged package or a newer gateway does not mean this client has updated. */
function upgraded(): boolean {
  if (window.location.pathname.startsWith('/notch')) return false;
  if (!isTauriRuntime() && hostedGatewayUrl() === null) return false;
  try {
    const previous = localStorage.getItem(versionKey);
    localStorage.setItem(versionKey, fauveVersion);
    if (previous === null) {
      // Before version tracking, a configured client already had both of these at startup.
      // Read before Preferences saves the default theme for a fresh install.
      return (
        localStorage.getItem('fauve.theme') !== null &&
        parseBook(localStorage.getItem(connectionsStorageKey)).connections.length > 0
      );
    }
    return /^\d+\.\d+\.\d+$/.test(previous) && compareVersions(fauveVersion, previous) > 0;
  } catch {
    return false;
  }
}

@Injectable({ providedIn: 'root' })
export class UpdateArrival {
  private readonly aura = inject(RestartAura);
  private readonly destroy = inject(DestroyRef);
  readonly phase = signal<'pending' | 'revealing' | 'updated' | null>(
    upgraded() ? 'pending' : null,
  );

  /** Wait for the first route and a visible frame, including after an install on quit. */
  start(): void {
    if (this.phase() !== 'pending') return;
    this.phase.set('revealing');
    const frame = requestAnimationFrame(() => void this.show());
    this.destroy.onDestroy(() => cancelAnimationFrame(frame));
  }

  private async show(): Promise<void> {
    await this.aura.reveal();
    if (this.destroy.destroyed) return;
    this.phase.set('updated');
    const timer = window.setTimeout(() => this.phase.set(null), 2500);
    this.destroy.onDestroy(() => window.clearTimeout(timer));
  }
}
