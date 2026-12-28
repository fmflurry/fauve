import { Injectable, computed, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '@/connection/gateway-connection';
import {
  gatewayStatusLabel,
  isGatewayPhase,
  type GatewayPhase,
} from '@/core/rules/gateway-status.rule';

@Injectable({ providedIn: 'root' })
export class GatewaySupervisor {
  private readonly phaseState = signal<GatewayPhase>(isTauriRuntime() ? 'starting' : 'external');
  readonly phase = this.phaseState.asReadonly();
  readonly label = computed(() => gatewayStatusLabel(this.phaseState()));

  note(phase: GatewayPhase): void {
    this.phaseState.set(phase);
  }

  constructor() {
    if (!isTauriRuntime()) {
      return;
    }
    void this.watch();
  }

  private async watch(): Promise<void> {
    for (;;) {
      await this.refresh();
      await delay(1000);
    }
  }

  private async refresh(): Promise<void> {
    try {
      const status = await invoke<{ phase: string }>('gateway_supervisor_status');
      if (typeof status?.phase === 'string' && isGatewayPhase(status.phase)) {
        this.note(status.phase);
      }
    } catch {
      this.note('unavailable');
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
