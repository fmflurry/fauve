import { translate } from '@/core/i18n';
import { Injectable, computed, inject, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import {
  activateConnection,
  activeRecord,
  connectionsStorageKey,
  defaultGatewayUrl,
  insertConnection,
  legacyTokenKey,
  legacyUrlKey,
  migrateLegacy,
  normalizeName,
  normalizeUrl,
  parseBook,
  removeConnection,
  serializeBook,
  updateConnection,
  connectionNameFromUrl,
  type ConnectionBook,
  type ConnectionRecord,
} from '@/connection/connection-book';
import { inferDesktopMode } from '@/core/rules/desktop-mode.rule';
import { outboxKey } from '@/core/rules/outbox-key.rule';
import { GatewayUrlPort } from '@/modules/bots/core/ports/gateway-url.port';
import {
  BrowserSecretStore,
  DeviceSecretStore,
  SECRET_STORE,
  TauriSecretStore,
  type SecretStore,
} from '@/connection/secret-store';

type ConnectionDefaults = {
  mode: string;
  gatewayUrl: string;
};

function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function removeRaw(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage can be blocked; the in-memory book still applies for this session.
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function hostedGatewayUrl(): string | null {
  if (typeof document === 'undefined') {
    return null;
  }
  return document.querySelector('meta[name="fauve-gateway"]') === null
    ? null
    : window.location.origin;
}

function fallbackUrl(): string {
  return hostedGatewayUrl() ?? defaultGatewayUrl;
}

async function redeemPairingCode(url: string, code: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${normalizeUrl(url).replace(/\/+$/, '')}/v1/pairing/redeem`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code.trim().toUpperCase() }),
    });
  } catch {
    throw new Error(translate('The server could not be reached'));
  }
  const payload: unknown = await response.json().catch(() => null);
  const { parseDeviceSession } = await import('@fauve/shared');
  const session = parseDeviceSession(payload);
  if (response.ok && session.success) {
    return session.data.token;
  }
  throw new Error(translate('The pairing code was not accepted'));
}

@Injectable({ providedIn: 'root' })
export class GatewayConnection extends GatewayUrlPort {
  private readonly browserSecrets = inject(BrowserSecretStore);
  private readonly secretOverride = inject(SECRET_STORE, { optional: true });
  private readonly secrets: SecretStore =
    this.secretOverride ??
    (isTauriRuntime()
      ? new TauriSecretStore()
      : hostedGatewayUrl() !== null
        ? new DeviceSecretStore()
        : this.browserSecrets);
  private readonly bookState = signal<ConnectionBook>(parseBook(readRaw(connectionsStorageKey)));
  private readonly urlState = signal(activeRecord(this.bookState())?.url ?? fallbackUrl());
  private readonly tokenState = signal('');
  private readonly keychainErrorState = signal<string | null>(null);
  private preparePromise: Promise<void> | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();

  readonly url = this.urlState.asReadonly();
  readonly mode = computed(() => inferDesktopMode(this.urlState()));
  readonly connections = computed(() => this.bookState().connections);
  readonly activeId = computed(() => this.bookState().activeId);
  readonly keychainError = this.keychainErrorState.asReadonly();

  current(): string {
    return this.urlState();
  }

  token(): string {
    return this.tokenState();
  }

  prepare(): Promise<void> {
    this.preparePromise ??= this.prepareOnce();
    return this.preparePromise;
  }

  save(url: string): void {
    const next = normalizeUrl(url);
    this.urlState.set(next);
    const active = activeRecord(this.bookState());
    if (active === null) {
      return;
    }
    this.commit(updateConnection(this.bookState(), { ...active, url: next }));
  }

  connect(url: string, token: string, name = ''): Promise<void> {
    return this.enqueue(async () => {
      await this.prepare();
      const active = activeRecord(this.bookState());
      const normalized = normalizeUrl(url);
      const chosen = name.trim();
      if (active) {
        await this.writeServer(
          active.id,
          chosen.length > 0 ? chosen : active.name,
          normalized,
          token,
          token.trim().length === 0,
        );
        return;
      }
      await this.createServer(
        chosen.length > 0 ? chosen : connectionNameFromUrl(normalized),
        normalized,
        token,
      );
    });
  }

  async pairNewServer(url: string, code: string): Promise<void> {
    const token = await redeemPairingCode(url, code);
    await this.enqueue(async () => {
      await this.prepare();
      const id = crypto.randomUUID();
      if (!(await this.storeSecret(id, token))) {
        throw new Error(translate('Unlock the keychain, then request a new pairing code.'));
      }
      const record = { id, url, name: connectionNameFromUrl(url) };
      const previous = this.bookState();
      if (!this.commit(activateConnection(insertConnection(previous, record), id))) {
        this.bookState.set(previous);
        await this.secrets.delete(id);
        throw new Error(
          translate('Could not save this gateway. Check storage and request a new code.'),
        );
      }
      this.urlState.set(url);
      this.tokenState.set(token);
    });
  }

  async pair(url: string, code: string, name = ''): Promise<void> {
    const token = await redeemPairingCode(url, code);
    await this.connect(url, token, name);
    const id = this.bookState().activeId;
    if (id !== null && this.secrets instanceof DeviceSecretStore) {
      this.secrets.keep(id, token);
    }
  }

  tokenKept(id: string): boolean {
    return isTauriRuntime() || (this.secrets instanceof DeviceSecretStore && this.secrets.kept(id));
  }

  addServer(name: string, url: string, token: string): Promise<string> {
    return this.enqueue(() => this.createServer(name, url, token));
  }

  updateServer(
    id: string,
    name: string,
    url: string,
    token: string,
    keepToken: boolean,
  ): Promise<void> {
    return this.enqueue(() => this.writeServer(id, name, url, token, keepToken));
  }

  removeServer(id: string): Promise<boolean> {
    return this.enqueue(() => this.deleteServer(id));
  }

  activate(id: string): Promise<boolean> {
    return this.enqueue(() => this.makeActive(id));
  }

  async hasToken(id: string): Promise<boolean> {
    const secret = await this.readSecret(id);
    return secret.length > 0;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(task, task);
    this.writeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async createServer(name: string, url: string, token: string): Promise<string> {
    await this.prepare();
    const normalized = normalizeUrl(url);
    const record: ConnectionRecord = {
      id: crypto.randomUUID(),
      name: normalizeName(name, normalized),
      url: normalized,
    };
    const secret = token.trim();
    await this.storeSecret(record.id, secret);
    const book = insertConnection(this.bookState(), record);
    this.commit(book);
    if (book.activeId === record.id) {
      this.urlState.set(record.url);
      this.tokenState.set(secret);
    }
    return record.id;
  }

  private async writeServer(
    id: string,
    name: string,
    url: string,
    token: string,
    keepToken: boolean,
  ): Promise<void> {
    await this.prepare();
    const existing = this.bookState().connections.find((item) => item.id === id);
    if (existing === undefined) {
      return;
    }
    const normalized = normalizeUrl(url);
    const record: ConnectionRecord = {
      id,
      name: normalizeName(name, normalized),
      url: normalized,
    };
    if (!keepToken) {
      const secret = token.trim();
      await this.storeSecret(id, secret);
      if (this.bookState().activeId === id) {
        this.tokenState.set(secret);
      }
    }
    const book = updateConnection(this.bookState(), record);
    this.commit(book);
    if (normalized !== existing.url) {
      removeRaw(outboxKey(id));
    }
    if (book.activeId === id) {
      this.urlState.set(record.url);
    }
  }

  private async deleteServer(id: string): Promise<boolean> {
    await this.prepare();
    try {
      await this.secrets.delete(id);
    } catch {
      this.keychainErrorState.set(translate('The keychain is unavailable'));
      return false;
    }
    removeRaw(outboxKey(id));
    const book = removeConnection(this.bookState(), id);
    this.commit(book);
    return this.applyActive(book);
  }

  private async makeActive(id: string): Promise<boolean> {
    await this.prepare();
    const book = activateConnection(this.bookState(), id);
    if (book.activeId !== id) {
      return false;
    }
    this.commit(book);
    return this.applyActive(book);
  }

  private async prepareOnce(): Promise<void> {
    const legacyUrl = readRaw(legacyUrlKey);
    const legacyToken = readRaw(legacyTokenKey);
    const migration = migrateLegacy(this.bookState(), legacyUrl, legacyToken, crypto.randomUUID());
    let secretStored = true;
    if (migration.imported) {
      const current = await this.readSecret(migration.imported.id);
      if (current.length === 0) {
        secretStored = await this.storeSecret(migration.imported.id, migration.imported.secret);
      }
    }
    const persisted = this.commit(migration.book);
    if (secretStored && persisted) {
      if (migration.clearUrl) {
        removeRaw(legacyUrlKey);
      }
      if (migration.clearToken) {
        removeRaw(legacyTokenKey);
      }
    }
    if (migration.book.connections.length === 0) {
      if (secretStored) {
        this.tokenState.set('');
      }
      await this.prefillFromHost();
      return;
    }
    await this.applyActive(migration.book);
    if (
      !secretStored &&
      migration.imported &&
      this.bookState().activeId === migration.imported.id
    ) {
      this.tokenState.set(migration.imported.secret);
    }
  }

  private async prefillFromHost(): Promise<void> {
    if (!isTauriRuntime()) {
      this.urlState.set(fallbackUrl());
      return;
    }
    try {
      const defaults = await invoke<ConnectionDefaults>('connection_defaults');
      const gatewayUrl = defaults.gatewayUrl.trim();
      if (gatewayUrl.length > 0) {
        this.urlState.set(gatewayUrl);
      }
    } catch {
      return;
    }
  }

  private async applyActive(book: ConnectionBook): Promise<boolean> {
    const active = activeRecord(book);
    if (active === null) {
      this.urlState.set(fallbackUrl());
      this.tokenState.set('');
      return false;
    }
    this.tokenState.set('');
    this.urlState.set(active.url);
    this.tokenState.set(await this.readSecret(active.id));
    return true;
  }

  private async storeSecret(id: string, secret: string): Promise<boolean> {
    try {
      await this.secrets.set(id, secret);
      this.keychainErrorState.set(null);
      return true;
    } catch {
      this.keychainErrorState.set(translate('The keychain is unavailable'));
      return false;
    }
  }

  private async readSecret(id: string): Promise<string> {
    try {
      return await this.secrets.get(id);
    } catch {
      this.keychainErrorState.set(translate('The keychain is unavailable'));
      return '';
    }
  }

  private commit(book: ConnectionBook): boolean {
    this.bookState.set(book);
    try {
      localStorage.setItem(connectionsStorageKey, serializeBook(book));
      return true;
    } catch {
      return false;
    }
  }
}
