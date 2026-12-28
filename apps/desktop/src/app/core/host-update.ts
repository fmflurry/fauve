import { translate } from '@/core/i18n';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { parseHostUpdateStatus, type HostUpdateStatus } from '@fauve/shared';
import { GatewayConnection } from '@/connection/gateway-connection';
import { UpdateCheck } from '@/core/update-check';

const restartWaitMs = 75_000;

@Injectable({ providedIn: 'root' })
export class HostUpdateService {
  private readonly connection = inject(GatewayConnection);
  private readonly updateCheck = inject(UpdateCheck);
  private readonly statusState = signal<HostUpdateStatus | null>(null);
  private readonly problem = signal<string | null>(null);
  private readonly starting = signal(false);
  private readonly finished = signal<string | null>(null);
  private readonly stash = signal<string | null>(null);
  private timer?: ReturnType<typeof setTimeout>;
  private generation = 0;
  private deadline = 0;

  readonly status = this.statusState.asReadonly();
  readonly supported = computed(() => this.status()?.supported === true);
  readonly notice = this.finished.asReadonly();
  readonly stashSha = this.stash.asReadonly();
  readonly error = computed(() => {
    if (this.starting()) return null;
    const message = this.problem() ?? this.status()?.error;
    return message && /^exit status \d+\.?$/i.test(message.trim())
      ? translate('The update stopped. This gateway didn’t record which step failed.')
      : (message ?? null);
  });
  readonly recovery = computed(() => {
    if (this.problem())
      return translate(
        'If the problem continues, ask the server owner to check the gateway service and its logs.',
      );
    return (
      this.status()?.recovery ??
      translate(
        'Try again. If it still fails, the server owner can reinstall the required packages and rebuild the gateway using the steps below.',
      )
    );
  });
  readonly busy = computed(() => {
    const state = this.status()?.state;
    return this.starting() || (!this.error() && !!state && state !== 'idle' && state !== 'failed');
  });
  readonly step = computed(() => {
    if (this.starting()) return translate('Starting the update…');
    if (this.problem()) return null;
    const status = this.status();
    return status?.state === 'done'
      ? translate('Waiting for the gateway to reconnect…')
      : status?.step;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.reset());
    let first = true;
    effect(() => {
      this.connection.activeId();
      this.connection.current();
      this.connection.token();
      if (!first) {
        untracked(() => {
          this.reset();
          void this.load();
        });
      }
      first = false;
    });
  }

  private reset(): void {
    this.generation++;
    clearTimeout(this.timer);
    this.deadline = 0;
    this.statusState.set(null);
    this.stash.set(null);
    this.problem.set(null);
    this.finished.set(null);
    this.starting.set(false);
  }

  async load(): Promise<void> {
    if (this.busy()) return;
    await this.request('load', ++this.generation);
  }

  async startUpdate(): Promise<void> {
    if (this.busy()) return;
    this.problem.set(null);
    this.finished.set(null);
    this.starting.set(true);
    this.deadline = 0;
    const generation = ++this.generation;
    try {
      await this.request('start', generation);
    } finally {
      if (generation === this.generation) this.starting.set(false);
    }
  }

  private schedule(generation: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.request('poll', generation), 2_000);
  }

  private async request(kind: 'load' | 'start' | 'poll', generation: number): Promise<void> {
    try {
      const target = this.connection.activeId();
      const url = this.connection.current();
      await this.connection.prepare();
      if (
        kind === 'start' &&
        (target !== this.connection.activeId() || url !== this.connection.current())
      )
        return;
      if (generation !== this.generation) return;
      const base = this.connection.current().replace(/\/+$/, '');
      if (!base) throw new Error();
      const token = this.connection.token();
      const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
      if (kind === 'start') headers['content-type'] = 'application/json';
      const response = await fetch(`${base}/v1/host/update`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
        ...(kind === 'start' ? { method: 'POST', body: '{}' } : {}),
      });
      const body = await response.json().catch(() => null);
      if (generation !== this.generation) return;
      if (!response.ok) {
        if (kind === 'load') return;
        if (kind === 'poll' && response.status >= 500) throw new Error();
        if (response.status === 403 && body?.error?.code === 'cross_origin_denied') {
          this.problem.set(
            translate(
              'Open Fauve at the selected gateway’s own address or in the desktop app, then go to Settings › This server to update it.',
            ),
          );
          return;
        }
        this.problem.set(
          response.status === 403 || response.status === 401
            ? translate('Reconnect as the server owner to manage updates.')
            : typeof body?.error?.message === 'string'
              ? body.error.message
              : translate('The server refused the update request (HTTP {0}).', response.status),
        );
        return;
      }
      const parsed = parseHostUpdateStatus(body);
      if (!parsed.success) {
        if (kind !== 'load')
          this.problem.set(
            translate(
              'The server returned an unreadable update status. Reopen Settings to check its version.',
            ),
          );
        return;
      }
      const next = parsed.data;
      // The restarted gateway starts idle and no longer knows about the backup.
      if (next.stashSha) this.stash.set(next.stashSha);
      else if (kind === 'start' || next.state !== 'idle') this.stash.set(null);
      const previous = this.status();
      if (next.state === 'idle' && kind === 'poll') {
        const expected = previous?.toSha;
        const build = await this.updateCheck.refresh(expected ?? undefined);
        if (generation !== this.generation) return;
        if (!build) throw new Error();
        if (!expected || build.sha !== expected) {
          this.problem.set(
            translate(
              'The server is online at Fauve {0}, but the new build couldn’t be verified. Check the version and try again.',
              build.version,
            ),
          );
          return;
        }
        this.finished.set(translate('Server updated to Fauve {0} and restarted.', build.version));
      }
      if (next.state !== 'idle') this.finished.set(null);
      this.statusState.set(next);
      this.problem.set(null);
      if (next.state === 'idle' || next.state === 'failed') {
        this.deadline = 0;
        return;
      }
      if (next.state === 'done' || next.state === 'restarting') {
        this.waitForServer(generation);
      } else {
        this.deadline = 0;
        this.schedule(generation);
      }
    } catch {
      if (generation !== this.generation || kind === 'load') return;
      if (kind === 'start') {
        this.problem.set(
          translate(
            'Couldn’t confirm the update started. Check the server connection and reopen Settings to see its progress.',
          ),
        );
      } else {
        this.waitForServer(generation);
      }
    }
  }

  private waitForServer(generation: number): void {
    if (!this.deadline) this.deadline = Date.now() + restartWaitMs;
    if (Date.now() < this.deadline) {
      this.schedule(generation);
    } else {
      this.problem.set(
        translate(
          'The server didn’t confirm the update in time. Check that the gateway is running, then reopen Settings to verify its version.',
        ),
      );
    }
  }
}
