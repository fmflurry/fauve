import { translate } from '@/core/i18n';
import { Injectable, InjectionToken, inject, signal } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { invoke } from '@tauri-apps/api/core';
import { DesktopUpdates } from '@/core/desktop-updates';
import { isTauriRuntime } from '@/connection/gateway-connection';

export type InstallMode = 'both' | 'server' | 'client';
export type HostSetupState = {
  readonly installMode?: InstallMode | null;
  readonly gatewayUrl?: string;
  readonly kind: 'bundled' | 'dev' | 'external' | 'client' | 'missing';
  readonly dataDir: string | null;
  readonly defaultDataDir: string;
  readonly needsDataDir: boolean;
  readonly wizard: boolean;
  readonly logFile: string | null;
};

export type HostShell = {
  state(): Promise<HostSetupState>;
  chooseDataDir(path: string, mode: InstallMode): Promise<void>;
  finish(mode: InstallMode): Promise<void>;
  hideServer(): Promise<void>;
  pickFolder(start: string): Promise<string | null>;
  openLog?(): Promise<void>;
  startServer?(): Promise<void>;
  signInCodex?(): Promise<void>;
};

export const HOST_SHELL = new InjectionToken<HostShell>('HOST_SHELL', {
  providedIn: 'root',
  factory: () => tauriHostShell,
});

const tauriHostShell: HostShell = {
  state: () => invoke<HostSetupState>('host_setup_state'),
  chooseDataDir: (path, mode) => invoke<void>('host_setup_data_dir', { path, mode }),
  finish: (mode) => invoke<void>('host_setup_finish', { mode }),
  hideServer: () => invoke<void>('host_setup_hide'),
  openLog: () => invoke<void>('host_setup_open_log'),
  startServer: () => invoke<void>('host_setup_start_server'),
  signInCodex: () => invoke<void>('host_setup_codex_login'),
  async pickFolder(start) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const picked = await open({
      directory: true,
      multiple: false,
      defaultPath: start,
      title: translate('Choose where Fauve keeps its data'),
    });
    return typeof picked === 'string' ? picked : null;
  },
};

@Injectable({ providedIn: 'root' })
export class HostSetup {
  private readonly updates = inject(DesktopUpdates);
  private readonly shell = inject(HOST_SHELL);
  private readonly wizardState = signal(false);
  private checked: Promise<boolean> | null = null;

  readonly wizard = this.wizardState.asReadonly();

  state(): Promise<HostSetupState> {
    return this.shell.state();
  }

  wizardPending(): Promise<boolean> {
    if (!isTauriRuntime()) {
      this.wizardState.set(false);
      return Promise.resolve(false);
    }
    this.checked ??= this.shell.state().then(
      (state) => {
        this.wizardState.set(state.wizard);
        return state.wizard;
      },
      () => {
        this.wizardState.set(false);
        return false;
      },
    );
    return this.checked;
  }

  chooseDataDir(path: string, mode: InstallMode): Promise<void> {
    return this.shell.chooseDataDir(path, mode);
  }

  pickFolder(start: string): Promise<string | null> {
    return this.shell.pickFolder(start);
  }

  hideServer(): Promise<void> {
    return this.shell.hideServer();
  }

  openLog(): Promise<void> {
    return (
      this.shell.openLog?.() ?? Promise.reject(new Error(translate('Server log is unavailable.')))
    );
  }

  startServer(): Promise<void> {
    return (
      this.shell.startServer?.() ??
      Promise.reject(new Error(translate('Server start is unavailable.')))
    );
  }

  signInCodex(): Promise<void> {
    return (
      this.shell.signInCodex?.() ?? Promise.reject(new Error(translate('Codex CLI unavailable.')))
    );
  }

  async finish(mode: InstallMode): Promise<void> {
    await this.shell.finish(mode);
    this.checked = Promise.resolve(false);
    this.wizardState.set(false);
    void this.updates.start();
  }
}

export const firstRunGuard: CanActivateFn = async () => {
  const router = inject(Router);
  return (await inject(HostSetup).wizardPending()) ? router.parseUrl('/welcome') : true;
};
