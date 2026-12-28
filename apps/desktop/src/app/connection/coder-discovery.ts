import { translate } from '@/core/i18n';
import { effect, inject, Injectable, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { GatewayConnection, isTauriRuntime } from './gateway-connection';

@Injectable({ providedIn: 'root' })
export class CoderDiscovery {
  private connection = inject(GatewayConnection);
  readonly error = signal('');
  readonly enabled = signal(true);
  private key() {
    return 'fauve.coder.disabled.' + this.connection.activeId();
  }
  constructor() {
    if (!isTauriRuntime()) return;
    effect(() => {
      this.connection.activeId();
      try {
        this.enabled.set(localStorage.getItem(this.key()) !== '1');
      } catch {
        this.enabled.set(false);
      }
    });
    let pending = Promise.resolve();
    effect((cleanup) => {
      const token =
        this.enabled() && this.connection.mode() === 'client' ? this.connection.token() : '';
      const url = token ? this.connection.url() : '';
      let disposed = false;
      const sync = () => {
        pending = pending.then(async () => {
          if (disposed) return;
          try {
            await invoke('coder_connect', { url, token });
            if (!disposed) this.error.set('');
          } catch {
            if (!disposed)
              this.error.set(
                translate('Discovery could not start. Update the desktop app and reconnect.'),
              );
          }
        });
      };
      sync();
      const timer = token ? setInterval(sync, 30000) : undefined;
      cleanup(() => {
        disposed = true;
        clearInterval(timer);
      });
    });
  }
  toggle() {
    const next = !this.enabled();
    try {
      localStorage.setItem(this.key(), next ? '0' : '1');
    } catch {
      this.error.set(translate('Could not save this preference.'));
    }
    this.enabled.set(next);
  }
}
