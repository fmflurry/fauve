import { Injectable } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '@/connection/gateway-connection';

export type LoopbackReturn = {
  readonly state: string;
  readonly code: string | null;
  readonly error: string | null;
};

@Injectable({ providedIn: 'root' })
export class OAuthLoopback {
  available(): boolean {
    return isTauriRuntime();
  }

  async start(): Promise<string> {
    const port = await invoke<number>('oauth_loopback_start');
    return `http://127.0.0.1:${port}/callback`;
  }

  wait(state: string): Promise<LoopbackReturn> {
    return invoke<LoopbackReturn>('oauth_loopback_wait', { expectedState: state });
  }

  capture(port: number, path: string, expectedState?: string): Promise<string> {
    return invoke<string>('oauth_loopback_capture', {
      port,
      expectedPath: path,
      expectedState: expectedState ?? null,
    });
  }

  cancelCapture(): void {
    if (!this.available()) {
      return;
    }
    invoke('oauth_loopback_cancel').catch(() => undefined);
  }
}
