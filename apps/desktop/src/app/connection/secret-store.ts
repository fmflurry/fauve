import { Injectable, InjectionToken } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';

export const SECRET_STORE = new InjectionToken<SecretStore>('fauve.secretStore');

export interface SecretStore {
  get(account: string): Promise<string>;
  set(account: string, secret: string): Promise<void>;
  delete(account: string): Promise<void>;
}

@Injectable({ providedIn: 'root' })
export class BrowserSecretStore implements SecretStore {
  private readonly values = new Map<string, string>();

  async get(account: string): Promise<string> {
    return this.values.get(account) ?? '';
  }

  async set(account: string, secret: string): Promise<void> {
    if (secret.length === 0) {
      this.values.delete(account);
      return;
    }
    this.values.set(account, secret);
  }

  async delete(account: string): Promise<void> {
    this.values.delete(account);
  }
}

export const deviceTokenPrefix = 'fauve.token.';

export class DeviceSecretStore implements SecretStore {
  private readonly values = new Map<string, string>();

  async get(account: string): Promise<string> {
    return this.values.get(account) ?? localStorage.getItem(deviceTokenPrefix + account) ?? '';
  }

  async set(account: string, secret: string): Promise<void> {
    localStorage.removeItem(deviceTokenPrefix + account);
    if (secret.length === 0) {
      this.values.delete(account);
      return;
    }
    this.values.set(account, secret);
  }

  async delete(account: string): Promise<void> {
    this.values.delete(account);
    localStorage.removeItem(deviceTokenPrefix + account);
  }

  keep(account: string, secret: string): void {
    this.values.set(account, secret);
    try {
      localStorage.setItem(deviceTokenPrefix + account, secret);
    } catch {
      // Blocked storage: the token still works for this page; the next launch pairs again.
    }
  }

  kept(account: string): boolean {
    return localStorage.getItem(deviceTokenPrefix + account) !== null;
  }
}

export class TauriSecretStore implements SecretStore {
  async get(account: string): Promise<string> {
    const secret = await invoke<string>('keychain_get', { account });
    return typeof secret === 'string' ? secret : '';
  }

  async set(account: string, secret: string): Promise<void> {
    if (secret.length === 0) {
      await invoke('keychain_delete', { account });
      return;
    }
    await invoke('keychain_set', { account, secret });
  }

  async delete(account: string): Promise<void> {
    await invoke('keychain_delete', { account });
  }
}
