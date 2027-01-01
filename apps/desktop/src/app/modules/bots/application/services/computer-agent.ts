import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import type { ComputerCommand, ComputerResult } from '@fauve/shared';
import { GatewayConnection, isTauriRuntime } from '@/connection/gateway-connection';
import { HostSetup } from '@/connection/host-setup';
import { ComputersUseCase } from '@/modules/bots/application/use-cases/computers.use-case';
import {
  ComputerShellPort,
  type ComputerPermission,
  type ComputerShellStatus,
} from '@/modules/bots/core/ports/computers.port';
import {
  actionSentence,
  computerRegistration,
  toBase64,
} from '@/modules/bots/core/rules/computer-use';

const enabledKey = 'fauve.computerUse';
const idKey = 'fauve.computerId';

@Injectable()
export class ComputerAgent {
  private readonly useCase = inject(ComputersUseCase);
  private readonly shell = inject(ComputerShellPort);
  private readonly connection = inject(GatewayConnection);
  private readonly host = inject(HostSetup);
  private readonly enabledState = signal(read(enabledKey) !== 'off');
  private readonly statusState = signal<ComputerShellStatus | null>(null);
  private readonly problemState = signal<string | null>(null);
  private readonly lastActionState = signal<string | null>(null);
  private running: AbortController | null = null;
  retryMs = 5_000;

  readonly available = this.shell.available();
  readonly id = computerId();
  readonly enabled = this.enabledState.asReadonly();
  readonly status = this.statusState.asReadonly();
  readonly problem = this.problemState.asReadonly();
  readonly lastAction = this.lastActionState.asReadonly();

  constructor() {
    if (!this.available) {
      return;
    }
    effect(() => {
      this.connection.activeId();
      const enabled = this.enabledState();
      if (this.host.wizard()) {
        untracked(() => this.stop());
        return;
      }
      untracked(() => this.restart(enabled));
    });
  }

  setEnabled(enabled: boolean): void {
    store(enabledKey, enabled ? 'on' : 'off');
    this.enabledState.set(enabled);
  }

  async refreshStatus(): Promise<void> {
    if (!this.available) {
      return;
    }
    try {
      this.statusState.set(await this.shell.status());
    } catch {
      // The last status stands.
    }
  }

  async requestPermission(kind: ComputerPermission): Promise<void> {
    try {
      await this.shell.requestPermission(kind);
    } finally {
      await this.refreshStatus();
    }
  }

  stop(): void {
    this.running?.abort();
    this.running = null;
  }

  private restart(enabled: boolean): void {
    this.stop();
    const run = new AbortController();
    this.running = run;
    void this.loop(run.signal, enabled);
  }

  private async loop(signal: AbortSignal, enabled: boolean): Promise<void> {
    if (isTauriRuntime() && (await this.host.wizardPending().catch(() => false))) {
      return;
    }
    await this.connection.prepare().catch(() => undefined);
    await this.refreshStatus();
    if (signal.aborted) {
      return;
    }
    if (!enabled) {
      this.problemState.set(null);
      await this.useCase.unregister(this.id).catch(() => undefined);
      return;
    }
    let refreshAt = performance.now() + 20_000;
    while (!signal.aborted) {
      try {
        const status =
          performance.now() >= refreshAt || !this.statusState()
            ? await this.shell.status()
            : this.statusState()!;
        if (performance.now() >= refreshAt) refreshAt = performance.now() + 20_000;
        if (signal.aborted) return;
        this.statusState.set(status);
        if (!status.supported) {
          this.problemState.set(null);
          return;
        }
        const commands = await this.useCase.poll(
          this.id,
          computerRegistration(status, true),
          signal,
        );
        this.problemState.set(null);
        for (const command of commands) {
          await this.runCommand(command, signal);
        }
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        this.problemState.set(error instanceof Error ? error.message : 'Gateway unavailable');
        await pause(this.retryMs, signal);
      }
    }
  }

  private async runCommand(command: ComputerCommand, signal: AbortSignal): Promise<void> {
    let result: ComputerResult;
    if (signal.aborted) {
      result = { ok: false, message: 'Computer use was turned off on this computer.' };
    } else {
      result = await this.perform(command);
    }
    await this.useCase.answer(this.id, command.id, result).catch(() =>
      result.screenshotPng === undefined
        ? undefined
        : this.useCase
            .answer(this.id, command.id, {
              ok: false,
              message: 'The action ran, but its screenshot was too large to send.',
            })
            .catch(() => undefined),
    );
  }

  private async perform(command: ComputerCommand): Promise<ComputerResult> {
    let result: ComputerResult;
    try {
      const png = await this.shell.perform(
        command.action,
        command.capture,
        command.expectedScreen,
        command.sequence,
      );
      const sentence = actionSentence(command.action);
      this.lastActionState.set(sentence);
      result = {
        ok: true,
        message: sentence,
        ...(command.action.kind === 'release' || command.capture === 'none'
          ? {}
          : { screenshotPng: toBase64(png) }),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The action failed';
      result = { ok: false, message: message.slice(0, 300) };
      await this.refreshStatus();
    }
    return result;
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

function computerId(): string {
  const stored = read(idKey);
  if (
    stored !== null &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(stored)
  ) {
    return stored;
  }
  const id = crypto.randomUUID();
  store(idKey, id);
  return id;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Kept for this session only.
  }
}
