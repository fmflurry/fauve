import { translate } from '@/core/i18n';
import { copyText } from '@/context-menu/clipboard';
import { pairingOrigin } from '@/connection/pairing-address';
import { Transmission } from './transmission.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  model,
  signal,
  untracked,
  output,
} from '@angular/core';
import { AssemblyGuide } from '../first-run/assembly-guide.component';
import { HostSetup } from '@/connection/host-setup';
import { GatewaySupervisor } from '@/connection/gateway-supervisor';
import { DatePipe } from '@angular/common';
import { invoke } from '@tauri-apps/api/core';
import qrcode from 'qrcode-generator';
import { GatewayConnection, isTauriRuntime } from '@/connection/gateway-connection';
import { ServerSettingsFacade } from '@/modules/bots/application/facades/server-settings.facade';

const restartingNotice = 'The gateway is restarting. Wait until it is available before pairing.';

@Component({
  selector: 'fauve-phone-setup',
  imports: [Transmission, DatePipe, AssemblyGuide],
  templateUrl: './phone-setup.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './phone-setup.component.css',
})
export class PhoneSetup {
  protected readonly tr = translate;

  readonly settings = inject(ServerSettingsFacade);
  private readonly connection = inject(GatewayConnection);
  private readonly supervisor = inject(GatewaySupervisor, { optional: true });
  readonly device = signal('ios');
  readonly paired = output<string>();
  readonly connected = signal('');
  readonly result = signal('');
  readonly copyResult = signal('');
  async copyPairingLink(): Promise<void> {
    const made = this.active();
    const origin = this.origin();
    if (!made || !origin || made.platform === 'ios') return;
    try {
      await copyText(origin + '/pair#' + made.code);
      if (this.active() === made)
        this.copyResult.set(translate('Link copied. Paste it in the client installer.'));
    } catch {
      if (this.active() === made)
        this.copyResult.set(translate('Copy unavailable. Enter the address and code separately.'));
    }
  }
  readonly pendingAddress = signal('');
  private readonly issuedOrigin = signal<string | null>(null);
  readonly active = this.settings.pairing.asReadonly();
  pair(scan = false): void {
    this.result.set('');
    this.copyResult.set('');
    this.issuedOrigin.set(scan ? this.origin() : null);

    const platform = this.device();
    if (platform === 'darwin' || platform === 'linux') {
      this.settings.pairDevice({ platform, name: platform === 'darwin' ? 'Mac' : 'PC' });
    } else {
      this.settings.pairDevice();
    }
  }
  readonly desktop = signal(false);
  readonly address = model('');
  readonly problem = signal('');
  readonly busy = signal(false);
  readonly configuring = signal(false);
  readonly restarting = signal(false);
  readonly origin = computed(() => pairingOrigin(this.address()));
  readonly qr = computed(() => {
    const origin = this.issuedOrigin();
    const made = this.active();
    if (!origin || made?.platform !== 'ios') return null;
    const code = qrcode(0, 'M');
    code.addData(origin + '/pair#' + made.code);
    code.make();
    return code.createDataURL(6, 24);
  });
  private sawRestart = false;
  constructor() {
    const host = inject(HostSetup);
    effect((onCleanup) => {
      if (!this.restarting()) {
        this.sawRestart = false;
        return;
      }
      const phase = this.supervisor?.phase() ?? 'running';
      if (phase !== 'running') {
        this.sawRestart = true;
        return;
      }
      if (this.sawRestart) {
        untracked(() => {
          this.restarting.set(false);
          if (this.problem() === restartingNotice) {
            this.problem.set('');
          }
        });
        return;
      }
      const settle = setTimeout(() => {
        if (this.restarting() && (this.supervisor?.phase() ?? 'running') === 'running') {
          this.restarting.set(false);
          if (this.problem() === restartingNotice) {
            this.problem.set('');
          }
        }
      }, 4000);
      onCleanup(() => clearTimeout(settle));
    });
    effect((onCleanup) => {
      const made = this.active();
      if (!made) return;
      const expires = Date.parse(made.expiresAt) - Date.now();
      const expiry = setTimeout(() => this.finish(made, 'expired'), Math.max(0, expires));
      let stopped = false;
      let poll: ReturnType<typeof setTimeout>;
      const check = async () => {
        if (!made.id || made !== this.active()) return;
        try {
          const state = await this.settings.pairingState(made.id);
          if (stopped) return;
          if (state !== 'pending') {
            this.finish(made, state);
            return;
          }
        } catch {
          // A gateway restart can interrupt polling. The local expiry still applies.
        }
        if (!stopped && made === this.active()) poll = setTimeout(check, 2500);
      };
      if (made.id) poll = setTimeout(check, 2000);
      onCleanup(() => {
        stopped = true;
        clearTimeout(poll);
        clearTimeout(expiry);
      });
    });

    if (isTauriRuntime() && this.connection.mode() === 'host')
      void host
        .state()
        .then(({ kind }) => {
          this.desktop.set(kind === 'bundled');
          if (kind === 'bundled' || kind === 'external' || kind === 'dev') void this.detect(false);
        })
        .catch(() => this.problem.set(translate('Could not read the local server configuration.')));
  }
  private finish(
    made: import('@fauve/shared').PairingCode,
    state: 'paired' | 'expired' | 'cancelled',
  ): void {
    if (made !== this.active()) return;
    this.settings.pairing.set(null);
    if (state === 'paired') {
      this.connected.set(made.name);
      this.paired.emit(made.name);
    } else {
      this.result.set(
        state === 'expired'
          ? translate('Code expired. Request a new one.')
          : translate('Code cancelled.'),
      );
    }
  }

  async cancel(): Promise<void> {
    const made = this.active();
    if (!made?.id) return;
    this.busy.set(true);
    this.configuring.set(true);
    this.problem.set('');
    try {
      const state = await this.settings.pairingState(made.id, true);
      this.finish(made, state === 'paired' ? 'paired' : 'cancelled');
    } catch {
      this.problem.set(
        translate('Could not cancel this code. Try again or wait until it expires.'),
      );
    } finally {
      this.busy.set(false);
      this.configuring.set(false);
    }
  }
  async detect(enable: boolean): Promise<void> {
    this.busy.set(true);
    if (enable) this.configuring.set(true);
    this.problem.set('');
    try {
      const result = await invoke<[string, boolean] | null>('phone_address', { enable });
      const [address, pending] = result ?? [null, false];
      this.pendingAddress.set(pending && !enable && address ? address : '');
      if (address && (enable || !this.address() || this.address() === address)) {
        this.address.set(address);
        if (pending) {
          if (enable) {
            this.sawRestart = false;
            this.restarting.set(true);
          }
          this.problem.set(
            enable
              ? restartingNotice
              : translate(
                  'Tailscale detected. Enable it here to let this gateway accept the address.',
                ),
          );
        }
      } else if (enable && !address)
        this.problem.set(translate('No private HTTPS address found. Check Tailscale Serve.'));
    } catch (e) {
      if (enable) this.problem.set(String(e));
    } finally {
      this.busy.set(false);
      if (enable) this.configuring.set(false);
    }
  }
  async certificate(): Promise<void> {
    const origin = this.origin();
    if (!origin) return;
    const port = Number(new URL(origin).port || 443);
    if (port < 1024) {
      this.problem.set(
        translate('Include an HTTPS port above 1023 in the address, such as :4938.'),
      );
      return;
    }
    this.problem.set('');
    this.busy.set(true);
    this.configuring.set(true);
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const cert = await open({ title: translate('Choose the PEM certificate') });
      if (!cert) return;
      const key = await open({ title: translate('Choose the PEM private key') });
      if (!key) return;
      await invoke('phone_certificate', { cert, key, port });
      this.pendingAddress.set('');
      this.sawRestart = false;
      this.restarting.set(true);
      this.problem.set(restartingNotice);
    } catch (e) {
      this.problem.set(String(e));
    } finally {
      this.busy.set(false);
      this.configuring.set(false);
    }
  }
}
