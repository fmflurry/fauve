import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import type { InstallMode } from '@/connection/host-setup';
import { translate } from '@/core/i18n';
import { LanguagePicker } from '../language-picker.component';
import { AssemblyGuide } from './assembly-guide.component';
import { InstallationChoice } from './installation-choice.component';

type Update = {
  phase?: 'gateway' | 'desktop' | 'starting';
  error?: string;
  app?: string;
  url?: string;
  foreground?: boolean;
  done?: boolean;
};

@Component({
  selector: 'fauve-root',
  imports: [InstallationChoice, LanguagePicker, AssemblyGuide],
  templateUrl: './installer.component.html',
  styleUrls: ['./first-run.component.css', './setup-controls.css'],
  styles: `
    header {
      margin-bottom: 1.4rem;
    }
    h1 {
      font-size: 1.3rem;
      margin: 0;
    }
    a {
      color: var(--accent);
    }
    progress {
      width: 100%;
      accent-color: var(--accent);
    }
    .result {
      display: grid;
      grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
      align-items: center;
      gap: 1.5rem;
    }
    .message {
      display: grid;
      gap: 1rem;
    }
    @media (max-width: 40rem) {
      .result {
        grid-template-columns: 1fr;
        gap: 0.8rem;
      }
      fauve-assembly-guide {
        width: min(12rem, 55%);
        margin: auto;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Installer {
  protected readonly tr = translate;
  readonly mode = signal<InstallMode>('server');
  readonly missing = signal<string[] | null>(null);
  readonly status = signal<Update | null>(null);
  /** Null until the wizard says that this computer can update its gateway. */
  readonly autoUpdate = signal<boolean | null>(null);
  private readonly token = location.hash.slice(1);

  constructor() {
    void this.check();
  }

  private async request(action: InstallMode | 'check') {
    const response = await fetch('/' + action, {
      method: 'POST',
      headers: {
        'X-Fauve-Install': this.token,
        ...(this.autoUpdate() ? { 'X-Fauve-Auto-Update': 'on' } : {}),
      },
    });
    if (!response.ok) throw new Error();
    return response;
  }

  async check(): Promise<void> {
    this.missing.set(null);
    try {
      const response = await this.request('check');
      const { missing, autoUpdate } = await response.json();
      this.missing.set(missing);
      this.autoUpdate.update((chosen) => chosen ?? autoUpdate);
    } catch {
      this.disconnected();
    }
  }

  async install(): Promise<void> {
    if (this.status()) return;
    this.status.set({});
    try {
      const response = await this.request(this.mode());
      const stream = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      let pending = '';
      for (;;) {
        const { value, done } = await stream.read();
        if (done) break;
        const lines = (pending + value).split('\n');
        pending = lines.pop()!;
        for (const line of lines) this.status.set(JSON.parse(line));
      }
      if (!this.status()?.done && !this.status()?.error) this.disconnected();
    } catch {
      this.disconnected();
    }
  }

  private disconnected() {
    this.status.set({ error: translate('Check the terminal and run the installer again.') });
  }
}
